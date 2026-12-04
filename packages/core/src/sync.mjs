// Privacy-safe sync payload builder, delta-bucket differ, and HTTP client.

import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { aggregateHourlyBuckets, DEFAULT_LOOKBACK_DAYS, MAX_BUCKETS_PER_SYNC } from './buckets.mjs';
import {
  applyAccountAttributionFilter,
  detectLocalActiveAccountHash,
  normalizeSha256Hex,
} from './account.mjs';
import { normalizeBaseUrl } from './invite.mjs';
import { syncPersonalAccountQuota } from './cloud-quota.mjs';
import { extractLocalSubscriptionQuota } from './quota.mjs';
import { scanLocalUsage } from './scanner.mjs';

export function deriveAnonymousDeviceId(seed) {
  const input = String(seed || '').trim() || randomBytes(16).toString('hex');
  return createHash('sha256').update(`agy-family-device:${input}`).digest('hex').slice(0, 16);
}

// Shared per-machine anonymous device ID (~/.config/agy-family/device-id) so repeated CLI
// invocations and Stop hooks on the same computer stay strictly idempotent.
export function getOrCreateSharedDeviceId({ home = homedir(), fallbackId = '' } = {}) {
  const filePath = join(home, '.config', 'agy-family', 'device-id');
  try {
    if (existsSync(filePath)) {
      const existing = readFileSync(filePath, 'utf8').trim();
      if (/^[a-zA-Z0-9_-]{8,32}$/.test(existing)) return existing;
    }
  } catch {
    // Fall through to generate a fresh anonymous device ID.
  }

  const nextId =
    typeof fallbackId === 'string' && /^[a-zA-Z0-9_-]{8,32}$/.test(fallbackId.trim())
      ? fallbackId.trim()
      : deriveAnonymousDeviceId();
  try {
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    try {
      chmodSync(dirname(filePath), 0o700);
    } catch {}
    writeFileSync(filePath, `${nextId}\n`, { encoding: 'utf8', mode: 0o600 });
    try {
      chmodSync(filePath, 0o600);
    } catch {
      // Ignore chmod errors on non-POSIX systems.
    }
  } catch {
    // Non-fatal if home directory is read-only.
  }
  return nextId;
}

export function bucketKey(bucket) {
  return `${bucket.hourMs}|${bucket.source}|${bucket.model}`;
}

export function bucketFingerprint(bucket) {
  return `${bucket.inputTokens}:${bucket.outputTokens}:${bucket.cacheReadTokens}:${bucket.thinkingTokens || 0}:${bucket.steps}:${bucket.estUsd}`;
}

export function diffSyncBuckets(buckets, syncedHashes = null, { fullSync = false } = {}) {
  const prev = syncedHashes && typeof syncedHashes === 'object' ? syncedHashes : {};
  const nextSyncedHashes = {};
  const changed = [];

  for (const b of buckets || []) {
    const key = bucketKey(b);
    const fp = bucketFingerprint(b);
    nextSyncedHashes[key] = fp;
    if (fullSync || prev[key] !== fp) {
      changed.push(b);
    }
  }

  return {
    buckets: changed,
    nextSyncedHashes,
    totalBuckets: (buckets || []).length,
    changedBuckets: changed.length,
  };
}

export async function buildSyncPayload({
  deviceId,
  clientKind = 'cli',
  clientVersion = '0.6.45',
  home,
  roots = null,
  sourceFilter = 'all',
  reader = null,
  fileCache = null,
  syncedHashes = null,
  expectedEmailHash = '',
  activeEmailHash = null,
  hintEmail = '',
  ideStateDbPath = '',
  sqlJsModule = null,
  accountLedger = null,
  fullSync = false,
  lookbackDays = DEFAULT_LOOKBACK_DAYS,
  now = Date.now(),
  refreshPersonalQuota = true,
  forcePersonalQuota = false,
  personalQuotaFetch = null,
} = {}) {
  if (refreshPersonalQuota !== false) {
    try {
      await syncPersonalAccountQuota({
        home,
        expectedEmailHash,
        now,
        force: forcePersonalQuota === true,
        fetchFn: personalQuotaFetch || undefined,
        env: personalQuotaFetch ? {} : undefined,
      });
    } catch {
      // Usage sync must still proceed when the personal quota read fails.
    }
  }
  const scan = await scanLocalUsage({ home, roots, sourceFilter, reader, fileCache });
  const sinceMs = now - Math.max(1, Number(lookbackDays) || DEFAULT_LOOKBACK_DAYS) * 24 * 60 * 60 * 1000;
  const allBuckets = aggregateHourlyBuckets(scan.entries, { sinceMs, now });

  const detected =
    activeEmailHash !== null && activeEmailHash !== undefined
      ? {
          emailHash: normalizeSha256Hex(activeEmailHash) || null,
          source: 'explicit',
          bySource: {
            desktop: normalizeSha256Hex(activeEmailHash) || null,
            cli: normalizeSha256Hex(activeEmailHash) || null,
          },
        }
      : await detectLocalActiveAccountHash({
          home,
          clientKind,
          expectedEmailHash,
          hintEmail,
          ideStateDbPath,
          sqlJsModule,
          now,
        });

  const attr = applyAccountAttributionFilter(allBuckets, {
    expectedEmailHash,
    activeEmailHash: detected.emailHash || '',
    activeBySource: detected.bySource,
    syncedHashes,
    ledger: accountLedger,
    now,
  });

  const useDelta = !fullSync && syncedHashes && typeof syncedHashes === 'object';
  const diff = diffSyncBuckets(attr.buckets, useDelta ? syncedHashes : null, { fullSync: !useDelta });
  const nextSyncedHashes =
    attr.hasMismatchSource && syncedHashes && typeof syncedHashes === 'object'
      ? { ...syncedHashes, ...diff.nextSyncedHashes }
      : diff.nextSyncedHashes;

  const cleanExpected = normalizeSha256Hex(expectedEmailHash);
  const effectiveStatus =
    diff.buckets.length > 0 && cleanExpected && attr.accountStatus === 'mismatch'
      ? 'verified'
      : attr.accountStatus;
  // On account mismatch, send an opaque non-PII sentinel hash (derived only from the board's own expectedEmailHash)
  // so the server reliably marks `mismatch` (including older boards) without exposing the member's unrelated personal
  // account email hash to offline dictionary reversal.
  const mismatchSentinelHash = cleanExpected
    ? createHash('sha256').update(`agy-family-mismatch:${cleanExpected}`).digest('hex')
    : null;
  const effectiveReportedHash =
    diff.buckets.length > 0 && cleanExpected && attr.accountStatus === 'mismatch'
      ? cleanExpected
      : effectiveStatus === 'mismatch'
        ? mismatchSentinelHash
        : detected.emailHash || null;

  const rawPlat = typeof process !== 'undefined' ? process.platform : '';
  const platformLabel = rawPlat === 'darwin' ? 'macOS' : rawPlat === 'win32' ? 'Windows' : rawPlat === 'linux' ? 'Linux' : '';
  const subscriptionQuota = extractLocalSubscriptionQuota({
    home,
    expectedEmailHash: cleanExpected,
    now,
  });

  const effectiveDeviceId = String(deviceId || deriveAnonymousDeviceId()).slice(0, 32);
  const canSendOdometer = Boolean(scan.complete && !(attr.pausedByMismatch && diff.buckets.length === 0));
  const sessionCutoffMs = now - 30 * 24 * 60 * 60 * 1000;
  // Anonymous per-conversation odometer: hashes `deviceId|source:filename` locally so zero filenames/paths leave the device.
  const sessionWatermarks = canSendOdometer && Array.isArray(scan.fileSummaries)
    ? scan.fileSummaries
        .filter((f) => (Number(f.steps) || 0) >= 2 && (!f.lastTsMs || f.lastTsMs >= sessionCutoffMs))
        .sort((a, b) => (Number(b.lastTsMs) || 0) - (Number(a.lastTsMs) || 0) || (Number(b.steps) || 0) - (Number(a.steps) || 0))
        .slice(0, 64)
        .map((f) => ({
          id: createHash('sha256').update(`${effectiveDeviceId}|${f.source}:${f.file}`).digest('hex').slice(0, 12),
          steps: Math.max(0, Math.floor(Number(f.steps) || 0)),
          tokens: Math.max(0, Math.floor(Number(f.tokens) || 0)),
          lastTsMs: Math.max(0, Math.floor(Number(f.lastTsMs) || 0)),
        }))
    : null;

  const payload = {
    schemaVersion: 1,
    syncMode: useDelta ? 'delta' : 'full',
    deviceId: effectiveDeviceId,
    client: {
      kind: clientKind === 'extension' ? 'extension' : 'cli',
      version: String(clientVersion || '0.6.45').slice(0, 24),
      ...(platformLabel ? { platform: platformLabel } : {}),
    },
    account: {
      emailHash: effectiveReportedHash,
      source: detected.source || 'none',
      status: effectiveStatus,
    },
    syncedAt: now,
    ...(scan.complete && ['verified', 'unbound', 'mismatch'].includes(effectiveStatus) && lookbackDays >= 7
      ? { usageThroughAt: now } : {}),
    lookbackDays: Math.max(1, Number(lookbackDays) || DEFAULT_LOOKBACK_DAYS),
    odometer: canSendOdometer ? scan.odometer || { dbFiles: 0, allTimeSteps: 0, allTimeTokens: 0 } : null,
    ...(sessionWatermarks ? { sessionWatermarks } : {}),
    ...(subscriptionQuota ? { subscriptionQuota } : {}),
    buckets: diff.buckets,
  };

  return {
    payload,
    scan,
    nextSyncedHashes,
    nextAccountLedger: attr.nextLedger,
    detectedAccount: detected,
    stats: {
      totalBuckets: diff.totalBuckets,
      changedBuckets: diff.changedBuckets,
      deltaSaved: Math.max(0, diff.totalBuckets - diff.changedBuckets),
      accountStatus: effectiveStatus,
      pausedByMismatch: attr.pausedByMismatch && diff.buckets.length === 0,
    },
  };
}

async function postSyncBatch(endpoint, token, payload, fetchFn, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${String(token || '').trim()}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) {
      throw new Error(json?.error || `Sync failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
    if (json?.ok !== true || !Number.isInteger(json.acceptedBuckets) || json.acceptedBuckets < 0 || json.acceptedBuckets > payload.buckets.length) {
      throw new Error('Invalid sync acknowledgement from board.');
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

export async function pushSyncPayload({ url, token, payload, fetchFn = globalThis.fetch, timeoutMs = 15_000, onBatchAccepted, assertCurrent } = {}) {
  const endpoint = `${normalizeBaseUrl(url)}/api/sync`;
  const { buckets = [], odometer, sessionWatermarks, subscriptionQuota, usageThroughAt, ...common } = payload;
  let acceptedBuckets = 0;
  let integrityBlocked = 0;
  let masterQuotaUpdated = false;
  // Send at least one request for an empty heartbeat. Attach quota/odometer only
  // to the last batch so their alerts are evaluated after all usage has arrived.
  for (let offset = 0; ; offset += MAX_BUCKETS_PER_SYNC) {
    const batch = buckets.slice(offset, offset + MAX_BUCKETS_PER_SYNC);
    const last = offset + batch.length === buckets.length;
    assertCurrent?.();
    // A failed or partially accepted earlier batch cannot be covered by the final one.
    const covered = last && usageThroughAt && acceptedBuckets === offset && !integrityBlocked;
    const body = { ...common, ...(last ? { odometer, ...(sessionWatermarks ? { sessionWatermarks } : {}), subscriptionQuota } : {}), ...(covered ? { usageThroughAt } : {}), buckets: batch };
    const { acceptedBucketIndexes, integrityBlockedBucketIndexes, ...result } = await postSyncBatch(endpoint, token, body, fetchFn, timeoutMs);
    acceptedBuckets += result.acceptedBuckets;
    integrityBlocked += result.integrityBlocked || 0;
    masterQuotaUpdated ||= Boolean(result.masterQuotaUpdated);
    if (!result.pausedByAccountMismatch && onBatchAccepted) {
      // Older boards return just a count. On a mixed acknowledgement their
      // accepted subset is unknown, so keep that batch pending for the next scan.
      let confirmed = [];
      if (result.acceptedBuckets === batch.length) {
        confirmed = batch;
      } else if (Array.isArray(acceptedBucketIndexes)) {
        const indexes = new Set(acceptedBucketIndexes);
        if (indexes.size !== acceptedBucketIndexes.length || indexes.size !== result.acceptedBuckets ||
          acceptedBucketIndexes.some((i) => !Number.isInteger(i) || i < 0 || i >= batch.length)) {
          throw new Error('Invalid bucket indexes in sync acknowledgement.');
        }
        confirmed = acceptedBucketIndexes.map((i) => batch[i]);
      }
      if (usageThroughAt && result.integrityBlocked) {
        const blocked = Array.isArray(integrityBlockedBucketIndexes) ? new Set(integrityBlockedBucketIndexes.map((i) => batch[i])) : null;
        confirmed = blocked ? confirmed.filter((b) => !blocked.has(b)) : [];
      }
      assertCurrent?.();
      await onBatchAccepted(confirmed);
    }
    if (last || result.pausedByAccountMismatch) {
      return { ...result, acceptedBuckets, integrityBlocked, masterQuotaUpdated };
    }
  }
}

export async function fetchMemberIdentity({ url, token, deviceId, fetchFn = globalThis.fetch }) {
  if (!token) throw new Error('Invite token is required.');
  const response = await fetchFn(`${normalizeBaseUrl(url)}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  let identity;
  if (response.ok) {
    const me = await response.json();
    if (!me.authenticated || !me.memberId) throw new Error('Invalid or revoked member invite.');
    identity = { memberId: me.memberId, memberName: me.memberName, expectedEmailHash: me.expectedEmailHash };
  } else if (response.status !== 404) {
    throw new Error(`Cannot verify this invite (HTTP ${response.status}).`);
  }
  if (identity?.expectedEmailHash === undefined) {
    // Older boards identify the member on /auth/me but return the current binding
    // only on /sync. Verify it with an empty heartbeat before scanning any usage.
    const heartbeat = await pushSyncPayload({ url, token, fetchFn, payload: { deviceId, buckets: [] } });
    const member = heartbeat.member;
    if (!member?.id || (identity && member.id !== identity.memberId)) throw new Error('Cannot verify member identity.');
    identity = { memberId: member.id, memberName: member.name || identity?.memberName, expectedEmailHash: member.expectedEmailHash };
  }
  const expected = identity.expectedEmailHash;
  if (expected !== null && expected !== '' && !normalizeSha256Hex(expected)) throw new Error('Cannot verify the bound account.');
  return { ...identity, expectedEmailHash: normalizeSha256Hex(expected) };
}

export async function fetchBoardSummary({
  url,
  viewKey = '',
  token = '',
  adminKey = '',
  period = 'today',
  fetchFn = globalThis.fetch,
  timeoutMs = 10_000,
} = {}) {
  const base = normalizeBaseUrl(url);
  const qs = new URLSearchParams({ period });
  const headers = {};
  if (viewKey) headers['X-View-Key'] = String(viewKey).trim();
  if (token) headers.Authorization = `Bearer ${String(token).trim()}`;
  if (adminKey) headers['X-Admin-Key'] = String(adminKey).trim();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${base}/api/board?${qs.toString()}`, {
      method: 'GET',
      redirect: 'error',
      headers,
      signal: controller.signal,
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json?.error || `Board fetch failed (HTTP ${res.status})`);
    return json;
  } finally {
    clearTimeout(timer);
  }
}

export async function requestWebLoginTicket({
  url,
  token = '',
  adminKey = '',
  readonly = false,
  ttlSec = 60,
  fetchFn = globalThis.fetch,
  timeoutMs = 10_000,
} = {}) {
  const base = normalizeBaseUrl(url);
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${String(token).trim()}`;
  if (adminKey) headers['X-Admin-Key'] = String(adminKey).trim();
  if (!headers.Authorization && !headers['X-Admin-Key']) {
    throw new Error('Not joined or linked to any family board. Run "agy-family join <invite>" or "agy-family host link".');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${base}/api/auth/ticket`, {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify({ readonly: Boolean(readonly), ttlSec }),
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) {
      throw new Error(json?.error || `Ticket request failed (HTTP ${res.status}): ${text.slice(0, 160)}`);
    }
    if (!json || typeof json !== 'object') {
      throw new Error('Invalid ticket response from board.');
    }
    const ticket = String(json.ticket || '').trim();
    if (!/^agt_[A-Za-z0-9_-]{16,128}$/.test(ticket)) {
      throw new Error('Board returned an invalid login ticket format.');
    }
    const baseParsed = new URL(base);
    if (json.enterUrl !== undefined && json.enterUrl !== null && String(json.enterUrl).trim() !== '') {
      let enterParsed;
      try {
        enterParsed = new URL(String(json.enterUrl));
      } catch {
        throw new Error('Board returned a malformed login URL.');
      }
      if (
        (enterParsed.protocol !== 'http:' && enterParsed.protocol !== 'https:') ||
        enterParsed.origin !== baseParsed.origin ||
        !enterParsed.pathname.endsWith('/auth/enter')
      ) {
        throw new Error('Board returned an untrusted login URL outside the configured board origin.');
      }
    }
    const safeEnterUrl = `${base}/auth/enter?t=${encodeURIComponent(ticket)}`;
    return {
      ...json,
      ticket,
      enterUrl: safeEnterUrl,
    };
  } finally {
    clearTimeout(timer);
  }
}
