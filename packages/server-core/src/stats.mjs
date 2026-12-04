// Transparent family board aggregation, period windows, cap evaluation,
// 24h activity timeline, member drill-down, CSV settlement export, and shared AI Credits reconciliation.

import {
  BUILTIN_RATES_MAP,
  estimateCacheSavedUsd,
  estimateUsageUsd,
  fetchRemotePricingCache,
  isKnownModelRate,
  isValidRateEntry,
  lookupRates,
  normalizeModelKey,
  PRICING_RETRY_COOLDOWN_MS,
  PRICING_TTL_MS,
} from '../../core/src/pricing.mjs';
import { normalizeModelName } from '../../core/src/protobuf.mjs';
import { clampSyncIntervalSeconds } from '../../core/src/sync-interval-policy.mjs';
import { DEFAULT_SETTINGS, MAX_FAMILY_MEMBERS } from './schema.mjs';
import { assessQuotaWindows, deviceCoverageSql } from './usage-coverage.mjs';
import { sendDedupedAlert } from './webhooks.mjs';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function computeBucketCostParts(row, settings = {}) {
  const inp = Math.max(0, Number(row.input_tokens) || 0);
  const out = Math.max(0, Number(row.output_tokens) || 0);
  const cached = Math.max(0, Number(row.cache_read_tokens) || 0);
  const modName = normalizeModelName(row.model);
  const rate = lookupRates(modName, {
    customPricing: settings.customPricing || null,
    pricingCache: settings.pricingCache || null,
    useLocalSources: false,
    fallback: true,
  });
  if (inp + out + cached <= 0) {
    return {
      usd: 0,
      inputUsd: 0,
      outputUsd: 0,
      cacheReadUsd: 0,
      rate: rate
        ? { input: rate.input, output: rate.output, cacheRead: rate.cacheRead, source: rate.source, isEstimated: Boolean(rate.isFallback) }
        : null,
    };
  }
  const inputUsd = (inp * (rate?.input || 0)) / 1_000_000;
  const outputUsd = (out * (rate?.output || 0)) / 1_000_000;
  const cacheReadUsd = (cached * (rate?.cacheRead || 0)) / 1_000_000;
  const usd = Math.round((inputUsd + outputUsd + cacheReadUsd) * 10_000) / 10_000;
  return {
    usd,
    inputUsd,
    outputUsd,
    cacheReadUsd,
    rate: rate
      ? { input: rate.input, output: rate.output, cacheRead: rate.cacheRead, source: rate.source, isEstimated: Boolean(rate.isFallback) }
      : null,
  };
}

export function buildEffectivePricingTable(settings = {}) {
  const merged = new Map();
  const addLayer = (mapObj, sourceLabel, isCustom) => {
    if (!mapObj || typeof mapObj !== 'object') return;
    for (const [rawKey, entry] of Object.entries(mapObj)) {
      const id = normalizeModelKey(rawKey);
      if (!id || !isValidRateEntry(entry)) continue;
      const prev = merged.get(id);
      merged.set(id, {
        id,
        label: (entry.label && String(entry.label).trim()) || prev?.label || rawKey,
        input: Number(entry.input),
        output: Number(entry.output),
        cacheRead: Number(entry.cacheRead ?? 0),
        source: sourceLabel,
        isCustom: Boolean(isCustom),
      });
    }
  };
  addLayer(BUILTIN_RATES_MAP, 'builtin', false);
  const cacheSrc = settings.pricingCache?.source || 'models.dev';
  addLayer(settings.pricingCache?.rates, cacheSrc, false);
  addLayer(settings.customPricing, 'custom', true);

  return Array.from(merged.values()).sort((a, b) => {
    if (a.isCustom !== b.isCustom) return a.isCustom ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
}

export function computeBucketUsdServer(row, settings = {}) {
  return computeBucketCostParts(row, settings).usd;
}

export async function syncServerPricingCache(
  db,
  { source = 'auto', force = false, now = Date.now(), fetchFn = globalThis.fetch } = {},
) {
  const row = await db.get("SELECT value FROM settings WHERE key = 'pricingCache'");
  let existing = null;
  if (row?.value) {
    try {
      existing = JSON.parse(row.value);
    } catch {
      existing = null;
    }
  }

  if (!force && existing && typeof existing === 'object') {
    if (typeof existing.fetchedAt === 'number' && now - existing.fetchedAt < PRICING_TTL_MS) {
      return {
        ok: true,
        updated: false,
        skippedFresh: true,
        source: existing.source || 'cache',
        count: Object.keys(existing.rates || {}).length,
        fetchedAt: existing.fetchedAt,
      };
    }
    if (typeof existing.lastAttemptAt === 'number' && now - existing.lastAttemptAt < PRICING_RETRY_COOLDOWN_MS) {
      return {
        ok: true,
        updated: false,
        skippedCooldown: true,
        source: existing.source || 'builtin',
        count: Object.keys(existing.rates || {}).length,
        fetchedAt: existing.fetchedAt || null,
      };
    }
  }

  const res = await fetchRemotePricingCache({ existing, source, force, now, fetchFn });
  if (res.cache) {
    await db.run(
      `INSERT INTO settings (key, value, updated_at) VALUES ('pricingCache', ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [JSON.stringify(res.cache), now],
    );
  }
  return {
    ok: res.ok,
    updated: res.updated,
    notModified: res.notModified,
    error: res.error || null,
    source: res.cache?.source || existing?.source || 'builtin',
    count: Object.keys(res.cache?.rates || {}).length,
    fetchedAt: res.cache?.fetchedAt || existing?.fetchedAt || null,
  };
}

export function maskIpAddress(rawIp) {
  const s = String(rawIp || '').trim();
  if (!s || s === 'local' || s === '127.0.0.1' || s === '::1') return s ? 'local' : '';
  if (s.includes('.')) {
    const parts = s.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
  }
  if (s.includes(':')) {
    const parts = s.split(':').filter(Boolean);
    if (parts.length >= 2) return `${parts[0]}:${parts[1]}:*:*`;
  }
  return '***';
}

export function maskEmailDisplay(rawEmail) {
  const s = String(rawEmail || '').trim();
  if (!s) return '';
  const at = s.indexOf('@');
  if (at <= 0) return s;
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  if (local.includes('***')) return s;
  if (local.length <= 1) return `***@${domain}`;
  if (local.length === 2) return `${local[0]}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

export function formatBoardEmail(emailAddress, emailHint, maskEmail = true) {
  const full = String(emailAddress || '').trim();
  const hint = String(emailHint || '').trim();
  if (maskEmail) {
    return hint || maskEmailDisplay(full) || '';
  }
  return full || hint || '';
}

export function formatBoardIp(rawIp, maskIp = true) {
  const s = String(rawIp || '').trim();
  if (!s) return '';
  if (maskIp) return maskIpAddress(s);
  if (s === '127.0.0.1' || s === '::1' || s === 'local') return 'local';
  return s;
}

export function formatShortDeviceTag(rawId) {
  const s = String(rawId || '').trim();
  return s ? `#${s.slice(-4)}` : '';
}

export function roundUsd(n) {
  return Math.round((Number(n) || 0) * 10_000) / 10_000;
}

export function roundPct(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

const QUOTA_EPOCH_SENTINEL_MS = 86_400_000;

export function normalizePlanTierLabel(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const up = s.toUpperCase();
  if (up === 'ULTRA' || up.includes('ULTRA')) return 'Google AI Ultra';
  if (up === 'PRO' || up.includes('PRO')) return 'Google AI Pro';
  if (up === 'FREE') return 'Free';
  return s.slice(0, 40);
}

function parseQuotaPct(bucket, directPct) {
  if (directPct !== undefined && directPct !== null && directPct !== '') {
    const n = Number(directPct);
    if (Number.isFinite(n)) return Math.round(Math.max(0, Math.min(100, n)) * 10) / 10;
  }
  if (!bucket || typeof bucket !== 'object' || bucket.disabled === true) return null;
  if (bucket.remainingPct !== undefined && bucket.remainingPct !== null && bucket.remainingPct !== '') {
    const n = Number(bucket.remainingPct);
    if (Number.isFinite(n)) return Math.round(Math.max(0, Math.min(100, n)) * 10) / 10;
  }
  const frac = bucket.remainingFraction ?? bucket.remaining_fraction ?? bucket.remaining;
  if (frac !== undefined && frac !== null && frac !== '') {
    const f = Number(frac);
    if (Number.isFinite(f)) {
      const pct = f > 1 && f <= 100 ? f : f * 100;
      return Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
    }
  }
  return null;
}

function parseQuotaResetAt(bucket, directReset) {
  const raw = directReset ?? bucket?.resetAt ?? bucket?.reset_ts ?? bucket?.resetTime ?? bucket?.reset_time ?? null;
  if (raw === null || raw === undefined || raw === '') return null;
  const ms = typeof raw === 'number' ? raw : Date.parse(String(raw));
  if (!Number.isFinite(ms) || ms <= QUOTA_EPOCH_SENTINEL_MS) return null;
  return Math.round(ms);
}

export function normalizeSubscriptionQuotaPayload(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw.buckets && typeof raw.buckets === 'object' ? raw.buckets : raw;
  const g5Obj = b['gemini-5h'] || b.gemini5h || null;
  const gwObj = b['gemini-weekly'] || b.geminiWeekly || null;
  const tp5Obj = b['3p-5h'] || b.thirdParty5h || b.claude5h || null;
  const tpwObj = b['3p-weekly'] || b.thirdPartyWeekly || b.claudeWeekly || null;

  const gemini5hPct = parseQuotaPct(g5Obj, raw.gemini5hPct ?? raw.gemini_5h_pct);
  const gemini5hResetAt = parseQuotaResetAt(g5Obj, raw.gemini5hResetAt ?? raw.gemini_5h_reset_at);
  const geminiWeeklyPct = parseQuotaPct(gwObj, raw.geminiWeeklyPct ?? raw.gemini_weekly_pct);
  const geminiWeeklyResetAt = parseQuotaResetAt(gwObj, raw.geminiWeeklyResetAt ?? raw.gemini_weekly_reset_at);
  const thirdParty5hPct = parseQuotaPct(tp5Obj, raw.thirdParty5hPct ?? raw.third_party_5h_pct ?? raw.claude5hPct);
  const thirdParty5hResetAt = parseQuotaResetAt(tp5Obj, raw.thirdParty5hResetAt ?? raw.third_party_5h_reset_at ?? raw.claude5hResetAt);
  const thirdPartyWeeklyPct = parseQuotaPct(tpwObj, raw.thirdPartyWeeklyPct ?? raw.third_party_weekly_pct ?? raw.claudeWeeklyPct);
  const thirdPartyWeeklyResetAt = parseQuotaResetAt(tpwObj, raw.thirdPartyWeeklyResetAt ?? raw.third_party_weekly_reset_at ?? raw.claudeWeeklyResetAt);

  if (
    gemini5hPct === null &&
    geminiWeeklyPct === null &&
    thirdParty5hPct === null &&
    thirdPartyWeeklyPct === null
  ) {
    return null;
  }

  const rawObs = Number(raw.observedAt ?? raw.updatedAt ?? now);
  const maxFutureObs = now + 5 * 60_000;
  const observedAt = Number.isFinite(rawObs) && rawObs > QUOTA_EPOCH_SENTINEL_MS
    ? Math.min(Math.round(rawObs), maxFutureObs)
    : now;
  const planTier = normalizePlanTierLabel(raw.planTier ?? raw.plan_tier ?? raw.tier ?? '');
  const accountLabel = String(raw.accountLabel ?? raw.account_label ?? raw.maskedEmail ?? '').trim().slice(0, 48);
  const source = String(raw.source || 'sync').trim().slice(0, 24) || 'sync';

  return {
    planTier,
    accountLabel,
    source,
    observedAt,
    gemini5hPct,
    gemini5hResetAt,
    geminiWeeklyPct,
    geminiWeeklyResetAt,
    thirdParty5hPct,
    thirdParty5hResetAt,
    thirdPartyWeeklyPct,
    thirdPartyWeeklyResetAt,
  };
}

function evalQuotaFamily(pct5hRaw, reset5hRaw, pctWkRaw, resetWkRaw, now) {
  const wkNum = pctWkRaw !== null && pctWkRaw !== undefined ? Number(pctWkRaw) : null;
  const h5Num = pct5hRaw !== null && pct5hRaw !== undefined ? Number(pct5hRaw) : null;
  const wkResetAt = resetWkRaw && Number(resetWkRaw) > QUOTA_EPOCH_SENTINEL_MS ? Number(resetWkRaw) : null;
  const h5ResetAt = reset5hRaw && Number(reset5hRaw) > QUOTA_EPOCH_SENTINEL_MS ? Number(reset5hRaw) : null;

  const wkResetDue = Boolean(wkResetAt && wkResetAt <= now);
  const weeklyPct = wkNum !== null && Number.isFinite(wkNum) ? (wkResetDue ? 100 : roundPct(wkNum)) : null;
  const weeklyBlocking = weeklyPct !== null && weeklyPct <= 0.5 && !wkResetDue;

  const h5ResetDue = Boolean(h5ResetAt && h5ResetAt <= now && !weeklyBlocking);
  const fiveHourPct = h5Num !== null && Number.isFinite(h5Num) ? (h5ResetDue ? 100 : roundPct(h5Num)) : null;

  let status = 'unknown';
  if (weeklyBlocking || (weeklyPct !== null && weeklyPct <= 0.5) || (fiveHourPct !== null && fiveHourPct <= 0.5)) {
    status = 'limited';
  } else if ((weeklyPct !== null && weeklyPct <= 20) || (fiveHourPct !== null && fiveHourPct <= 20)) {
    status = 'low';
  } else if (weeklyPct !== null || fiveHourPct !== null) {
    status = 'ok';
  }

  return {
    status,
    fiveHourPct,
    fiveHourResetAt: h5ResetAt && h5ResetAt > now ? h5ResetAt : null,
    fiveHourResetInMs: h5ResetAt && h5ResetAt > now ? h5ResetAt - now : null,
    weeklyPct,
    weeklyResetAt: wkResetAt && wkResetAt > now ? wkResetAt : null,
    weeklyResetInMs: wkResetAt && wkResetAt > now ? wkResetAt - now : null,
  };
}

export function evaluateSubscriptionQuotaRow(row, now = Date.now()) {
  if (!row) {
    return {
      configured: false,
      status: 'unconfigured',
      planTier: '',
      accountLabel: '',
      source: '',
      observedAt: null,
      updatedAt: null,
      stale: false,
      gemini: evalQuotaFamily(null, null, null, null, now),
      thirdParty: evalQuotaFamily(null, null, null, null, now),
    };
  }

  const gemini = evalQuotaFamily(
    row.gemini_5h_pct,
    row.gemini_5h_reset_at,
    row.gemini_weekly_pct,
    row.gemini_weekly_reset_at,
    now,
  );
  const thirdParty = evalQuotaFamily(
    row.third_party_5h_pct,
    row.third_party_5h_reset_at,
    row.third_party_weekly_pct,
    row.third_party_weekly_reset_at,
    now,
  );

  const observedAt = Number(row.observed_at) || Number(row.updated_at) || null;
  const updatedAt = Number(row.updated_at) || observedAt;
  const stale = Boolean(observedAt && now - observedAt > 2 * HOUR_MS);

  const statuses = [gemini.status, thirdParty.status];
  let status = 'ok';
  if (statuses.includes('limited')) status = 'limited';
  else if (statuses.includes('low')) status = 'low';
  else if (statuses.every((s) => s === 'unknown')) status = 'unknown';

  return {
    configured: true,
    status,
    memberId: row.member_id || null,
    planTier: row.plan_tier || '',
    accountLabel: row.account_label || '',
    source: row.source || 'sync',
    observedAt,
    updatedAt,
    stale,
    gemini,
    thirdParty,
  };
}

const TIER_RANK = Object.freeze({
  'Google AI Ultra': 3,
  'Google AI Pro': 2,
  Free: 1,
});

function pickConsensusPlanTier(masterRow, memberEntries) {
  if (masterRow?.plan_tier) return normalizePlanTierLabel(masterRow.plan_tier);
  const votes = new Map();
  for (const e of memberEntries) {
    const tier = normalizePlanTierLabel(e.row?.plan_tier || '');
    if (!tier) continue;
    const prev = votes.get(tier) || { count: 0, latestObserved: 0 };
    prev.count += 1;
    prev.latestObserved = Math.max(prev.latestObserved, e.observedAt);
    votes.set(tier, prev);
  }
  let best = '';
  let bestScore = null;
  for (const [tier, info] of votes.entries()) {
    const rank = TIER_RANK[tier] || 0;
    if (
      !bestScore ||
      info.count > bestScore.count ||
      (info.count === bestScore.count && rank > bestScore.rank) ||
      (info.count === bestScore.count && rank === bestScore.rank && info.latestObserved > bestScore.latestObserved)
    ) {
      best = tier;
      bestScore = { count: info.count, rank, latestObserved: info.latestObserved };
    }
  }
  return best;
}

function filterOutlierCandidates(list, { now, poolKey = '' }) {
  const outliers = [];
  if (!Array.isArray(list) || list.length < 2) {
    return { kept: list || [], outliers };
  }
  const freshMasters = list.filter((c) => c.isMaster && c.observedAt > 0 && now - c.observedAt <= 60 * 60_000);
  const kept = [];
  for (const c of list) {
    if (c.isMaster) {
      kept.push(c);
      continue;
    }
    // 1. Authoritative master guard: if master observed the SAME reset window within 60m AND at/after
    //    (or within 10m of) this member's observation, weekly/5h remaining % cannot jump back UP by >= 25%.
    const conflictingMaster = freshMasters.find(
      (m) => c.observedAt <= m.observedAt + 10 * 60_000 && m.effPct - c.effPct >= 25,
    );
    if (conflictingMaster) {
      outliers.push({
        poolKey,
        memberId: c.memberId,
        memberName: c.memberName,
        claimedPct: roundPct(c.effPct),
        referencePct: roundPct(conflictingMaster.effPct),
        referenceSource: 'master',
        observedAt: c.observedAt,
      });
      continue;
    }
    // 2. Peer consensus guard: if 2+ other distinct members observed within 15m and agree >= 25% higher
    const corroboratingPeers = list.filter(
      (p) =>
        p !== c &&
        p.memberId !== c.memberId &&
        Math.abs(p.observedAt - c.observedAt) <= 15 * 60_000 &&
        p.effPct - c.effPct >= 25,
    );
    if (corroboratingPeers.length >= 2) {
      const medianRef = corroboratingPeers.map((p) => p.effPct).sort((a, b) => a - b)[Math.floor(corroboratingPeers.length / 2)];
      outliers.push({
        poolKey,
        memberId: c.memberId,
        memberName: c.memberName,
        claimedPct: roundPct(c.effPct),
        referencePct: roundPct(medianRef),
        referenceSource: 'peers',
        observedAt: c.observedAt,
      });
      continue;
    }
    kept.push(c);
  }
  return { kept: kept.length > 0 ? kept : list, outliers };
}

function reconcileQuotaBucket(candidates, { now, maxAgeMs, poolKey = '' }) {
  const valid = candidates.filter((c) => c.pct !== null && c.pct !== undefined && Number.isFinite(Number(c.pct)));
  if (valid.length === 0) return { pct: null, resetAt: null, winner: null, outliers: [] };

  const fresh = valid.filter((c) => c.observedAt > 0 && now - c.observedAt <= maxAgeMs);
  const pool = fresh.length > 0 ? fresh : valid;

  const annotated = pool.map((c) => {
    const rawReset = c.resetAt && Number(c.resetAt) > QUOTA_EPOCH_SENTINEL_MS ? Number(c.resetAt) : null;
    const isActiveFuture = Boolean(rawReset && rawReset > now);
    const isExpired = Boolean(rawReset && rawReset <= now);
    return {
      ...c,
      rawReset,
      isActiveFuture,
      isExpired,
      effPct: isExpired ? 100 : Math.max(0, Math.min(100, Number(c.pct))),
    };
  });

  const activeFuture = annotated.filter((c) => c.isActiveFuture);
  if (activeFuture.length > 0) {
    // Pick the active window observed most recently (breaking ties by master priority then later reset),
    // reject physically impossible low-remaining outliers against fresh master/peer consensus,
    // then reconcile monotonically (minimum remaining %) across valid observations in that same reset window (±10 min).
    const newest = [...activeFuture].sort((a, b) => {
      if (b.observedAt !== a.observedAt) return b.observedAt - a.observedAt;
      if (a.isMaster !== b.isMaster) return a.isMaster ? -1 : 1;
      return b.rawReset - a.rawReset;
    })[0];
    const sameWindowRaw = activeFuture.filter((c) => Math.abs(c.rawReset - newest.rawReset) <= 10 * 60_000);
    const { kept: sameWindow, outliers } = filterOutlierCandidates(sameWindowRaw, { now, poolKey });
    sameWindow.sort((a, b) => {
      if (Math.abs(a.effPct - b.effPct) > 0.5) return a.effPct - b.effPct;
      if (b.observedAt !== a.observedAt) return b.observedAt - a.observedAt;
      if (a.isMaster !== b.isMaster) return a.isMaster ? -1 : 1;
      return b.rawReset - a.rawReset;
    });
    const winner = sameWindow[0];
    return { pct: winner.effPct, resetAt: winner.rawReset, winner, outliers };
  }

  const { kept: filtered, outliers } = filterOutlierCandidates(annotated, { now, poolKey });
  filtered.sort((a, b) => {
    const dt = Math.abs(b.observedAt - a.observedAt);
    if (dt <= 15 * 60_000 && Math.abs(a.effPct - b.effPct) > 0.5) return a.effPct - b.effPct;
    if (b.observedAt !== a.observedAt) return b.observedAt - a.observedAt;
    if (a.isMaster !== b.isMaster) return a.isMaster ? -1 : 1;
    return a.effPct - b.effPct;
  });
  const winner = filtered[0];
  return { pct: winner.effPct, resetAt: winner.rawReset, winner, outliers };
}

export function reconcileFamilySubscriptionQuota(allRows = [], membersRaw = [], now = Date.now()) {
  const rows = Array.isArray(allRows) ? allRows : [];
  const activeMembers = (membersRaw || []).filter((m) => m && (m.active === undefined || Boolean(m.active)));
  const memberById = new Map(activeMembers.map((m) => [m.id, m]));
  const mgrRow = activeMembers.find((m) => m.role === 'manager') || null;

  const masterRow = rows.find((r) => r && r.scope === 'master') || null;
  const memberQuotasById = new Map();
  const eligibleMembers = [];

  for (const r of rows) {
    if (!r || typeof r.scope !== 'string' || !r.scope.startsWith('member:')) continue;
    const mid = r.scope.slice(7);
    const m = memberById.get(mid);
    if (!m || m.last_account_status === 'mismatch') continue;
    const ev = evaluateSubscriptionQuotaRow(r, now);
    if (!ev.configured) continue;
    memberQuotasById.set(mid, ev);

    const isEligible =
      m.role === 'manager' ||
      (Boolean(m.expected_email_hash) && m.last_account_status === 'verified');
    if (isEligible) {
      eligibleMembers.push({
        row: r,
        member: m,
        observedAt: Number(r.observed_at || r.updated_at) || 0,
        updatedAt: Number(r.updated_at || r.observed_at) || 0,
        isMaster: m.role === 'manager',
      });
    }
  }

  const isManualMaster = Boolean(masterRow && masterRow.source === 'manual');
  const manualCutoffMs = isManualMaster ? Number(masterRow.updated_at || masterRow.observed_at || 0) : 0;
  const postManualMembers = isManualMaster
    ? eligibleMembers.filter((e) => e.observedAt > manualCutoffMs)
    : eligibleMembers;

  const authPlanTier = pickConsensusPlanTier(masterRow, postManualMembers);
  const tierAlignedMembers = authPlanTier
    ? postManualMembers.filter((e) => {
        if (e.isMaster) return true;
        const mt = normalizePlanTierLabel(e.row?.plan_tier || '');
        return !mt || mt === authPlanTier;
      })
    : postManualMembers;

  const allSources = [];
  if (masterRow) {
    allSources.push({
      row: masterRow,
      isMaster: true,
      memberId: masterRow.member_id || mgrRow?.id || null,
      memberName: mgrRow?.name || 'Master',
      role: 'manager',
      observedAt: Number(masterRow.observed_at || masterRow.updated_at) || 0,
      updatedAt: Number(masterRow.updated_at || masterRow.observed_at) || 0,
      source: masterRow.source || 'sync',
    });
  }
  for (const e of tierAlignedMembers) {
    // Avoid double-counting the manager's own older `member:<mgr>` row when `scope='master'` is already newer.
    if (masterRow && (e.isMaster || e.member.id === masterRow.member_id) && e.observedAt <= Number(masterRow.observed_at || masterRow.updated_at || 0)) {
      continue;
    }
    allSources.push({
      row: e.row,
      isMaster: e.isMaster,
      memberId: e.member.id,
      memberName: e.member.name,
      role: e.member.role === 'manager' ? 'manager' : 'member',
      observedAt: e.observedAt,
      updatedAt: e.updatedAt,
      source: e.row.source || 'sync',
    });
  }

  if (allSources.length === 0) {
    return {
      masterSubscriptionQuota: evaluateSubscriptionQuotaRow(null, now),
      memberQuotasById,
    };
  }

  const buildCands = (pctField, resetField) =>
    allSources.map((s) => ({
      pct: s.row[pctField],
      resetAt: s.row[resetField],
      observedAt: s.observedAt,
      updatedAt: s.updatedAt,
      isMaster: s.isMaster,
      memberId: s.memberId,
      memberName: s.memberName,
      role: s.role,
      source: s.source,
    }));

  const g5 = reconcileQuotaBucket(buildCands('gemini_5h_pct', 'gemini_5h_reset_at'), { now, maxAgeMs: 12 * HOUR_MS, poolKey: 'gemini-5h' });
  const gw = reconcileQuotaBucket(buildCands('gemini_weekly_pct', 'gemini_weekly_reset_at'), { now, maxAgeMs: 7 * DAY_MS, poolKey: 'gemini-weekly' });
  const c5 = reconcileQuotaBucket(buildCands('third_party_5h_pct', 'third_party_5h_reset_at'), { now, maxAgeMs: 12 * HOUR_MS, poolKey: '3p-5h' });
  const cw = reconcileQuotaBucket(buildCands('third_party_weekly_pct', 'third_party_weekly_reset_at'), { now, maxAgeMs: 7 * DAY_MS, poolKey: '3p-weekly' });
  const outliers = [...(g5.outliers || []), ...(gw.outliers || []), ...(c5.outliers || []), ...(cw.outliers || [])];

  const winners = [g5.winner, gw.winner, c5.winner, cw.winner].filter(Boolean);
  const latestObservedAt = winners.length > 0
    ? Math.max(...winners.map((w) => w.observedAt || 0))
    : Math.max(...allSources.map((s) => s.observedAt || 0));
  const latestUpdatedAt = winners.length > 0
    ? Math.max(...winners.map((w) => w.updatedAt || 0))
    : Math.max(...allSources.map((s) => s.updatedAt || 0));

  const freshContributorsMap = new Map();
  for (const s of allSources) {
    const isFresh = s.observedAt > 0 && now - s.observedAt <= 12 * HOUR_MS;
    if (!isFresh && !winners.some((w) => w.memberId === s.memberId && w.isMaster === s.isMaster)) continue;
    const key = s.memberId || (s.isMaster ? '__master__' : s.memberName);
    const prev = freshContributorsMap.get(key);
    if (!prev || s.observedAt > prev.observedAt) {
      freshContributorsMap.set(key, {
        id: s.memberId || null,
        name: s.memberName,
        role: s.role,
        isMaster: s.isMaster,
        observedAt: s.observedAt,
      });
    }
  }
  const contributors = Array.from(freshContributorsMap.values()).sort((a, b) => b.observedAt - a.observedAt);
  const hasMasterContrib = Boolean(masterRow) || contributors.some((c) => c.isMaster);
  const hasMemberContrib = contributors.some((c) => !c.isMaster);
  const syncMode = hasMemberContrib ? (hasMasterContrib ? 'reconciled' : 'collaborative') : 'master';
  const primaryWinner = g5.winner || gw.winner || c5.winner || cw.winner || allSources[0];

  const mergedRow = {
    scope: 'master',
    member_id: masterRow?.member_id || mgrRow?.id || primaryWinner?.memberId || null,
    account_label: masterRow?.account_label || mgrRow?.email_address || mgrRow?.email_hint || mgrRow?.name || '',
    plan_tier: authPlanTier || masterRow?.plan_tier || '',
    gemini_5h_pct: g5.pct,
    gemini_5h_reset_at: g5.resetAt,
    gemini_weekly_pct: gw.pct,
    gemini_weekly_reset_at: gw.resetAt,
    third_party_5h_pct: c5.pct,
    third_party_5h_reset_at: c5.resetAt,
    third_party_weekly_pct: cw.pct,
    third_party_weekly_reset_at: cw.resetAt,
    source: syncMode === 'master' ? (masterRow?.source || primaryWinner?.source || 'sync') : `family-${syncMode}`,
    observed_at: latestObservedAt || now,
    updated_at: latestUpdatedAt || now,
  };

  const evaluated = evaluateSubscriptionQuotaRow(mergedRow, now);
  return {
    masterSubscriptionQuota: {
      ...evaluated,
      syncMode,
      windowObservedAt: { 'gemini-5h': g5.winner?.observedAt, 'gemini-weekly': gw.winner?.observedAt,
        '3p-5h': c5.winner?.observedAt, '3p-weekly': cw.winner?.observedAt },
      contributorCount: contributors.length,
      contributors: contributors.map((c) => ({ name: c.name, role: c.role, observedAt: c.observedAt })),
      latestContributorName: contributors[0]?.name || '',
    },
    memberQuotasById,
    outliers,
  };
}

export async function loadMasterSubscriptionQuota(db, now = Date.now(), membersRaw = null) {
  try {
    const rows = await db.all('SELECT * FROM subscription_quotas');
    const members =
      Array.isArray(membersRaw)
        ? membersRaw
        : await db.all(
            'SELECT id, name, role, expected_email_hash, email_address, email_hint, last_account_status, active FROM members WHERE active = 1',
          );
    return reconcileFamilySubscriptionQuota(rows || [], members || [], now).masterSubscriptionQuota;
  } catch {
    return evaluateSubscriptionQuotaRow(null, now);
  }
}

export async function loadAllSubscriptionQuotas(db, now = Date.now(), membersRaw = null) {
  try {
    const rows = await db.all('SELECT * FROM subscription_quotas');
    const members =
      Array.isArray(membersRaw)
        ? membersRaw
        : await db.all(
            'SELECT id, name, role, expected_email_hash, email_address, email_hint, last_account_status, active FROM members WHERE active = 1',
          );
    return reconcileFamilySubscriptionQuota(rows || [], members || [], now);
  } catch {
    return {
      masterSubscriptionQuota: evaluateSubscriptionQuotaRow(null, now),
      memberQuotasById: new Map(),
    };
  }
}

/**
 * Resolve per-member percentage quota allocation across active family members.
 * - Members with explicit `quota_pct > 0` keep their pinned percentage.
 * - Members with `quota_pct == null` (default) automatically split the remaining `(100 - pinnedSum)%` equally.
 * - If pinned percentages exceed 100%, all shares are normalized proportionally to 100%.
 */
export function resolveFamilyQuotas(membersRaw = []) {
  const active = (membersRaw || []).filter((m) => m && (m.active === undefined || Boolean(m.active)));
  const result = new Map();
  if (active.length === 0) return result;

  const entries = active.map((m) => {
    const rawVal = m.quota_pct !== undefined ? m.quota_pct : m.quotaPct;
    const num = rawVal === null || rawVal === undefined || rawVal === '' ? NaN : Number(rawVal);
    const hasCustom = Number.isFinite(num) && num > 0;
    return {
      id: m.id,
      pinnedPct: hasCustom ? Math.min(100, Math.max(0.1, num)) : null,
      isAutoQuota: !hasCustom,
    };
  });

  const pinned = entries.filter((e) => !e.isAutoQuota);
  const auto = entries.filter((e) => e.isAutoQuota);
  const pinnedSum = pinned.reduce((sum, e) => sum + e.pinnedPct, 0);

  if (pinned.length === 0) {
    const equalShare = roundPct(100 / entries.length);
    for (const e of entries) {
      result.set(e.id, { quotaPct: equalShare, isAutoQuota: true });
    }
    return result;
  }

  if (pinnedSum <= 100) {
    const remaining = Math.max(0, 100 - pinnedSum);
    const autoShare = auto.length > 0 ? roundPct(Math.max(0.1, remaining / auto.length)) : 0;
    for (const e of entries) {
      result.set(e.id, {
        quotaPct: e.isAutoQuota ? autoShare : roundPct(e.pinnedPct),
        isAutoQuota: e.isAutoQuota,
      });
    }
    return result;
  }

  // Pinned sum > 100%: assign auto members a nominal equal weight before normalizing all shares to 100%.
  const autoNominal = auto.length > 0 ? Math.max(5, 100 / entries.length) : 0;
  const weightSum = pinnedSum + auto.length * autoNominal;
  for (const e of entries) {
    const w = e.isAutoQuota ? autoNominal : e.pinnedPct;
    result.set(e.id, {
      quotaPct: roundPct((w / weightSum) * 100),
      isAutoQuota: e.isAutoQuota,
    });
  }
  return result;
}

export function classifyQuotaPoolForModel(rawModel) {
  const s = String(rawModel || '').toLowerCase();
  if (
    s.includes('claude') ||
    s.includes('opus') ||
    s.includes('sonnet') ||
    s.includes('haiku') ||
    s.includes('fable') ||
    s.includes('gpt')
  ) {
    return 'thirdParty';
  }
  return s.includes('gemini') ? 'gemini' : null;
}

/**
 * Derive per-member real weekly subscription quota usage directly from the master / reconciled
 * subscription quota remaining % and each pool's automatic reset window (`weeklyResetAt - 7d`..`now`).
 * - Total allocated share across active members is 100% (manual pins + auto-inherited remainder via `quotasMap`).
 * - When a weekly pool resets back to 100% (or passes `weeklyResetAt`), every member's current-cycle quota
 *   consumption resets automatically to 0% while all historical `usage_buckets` stay intact in the DB.
 */
export function computeSubscriptionQuotaAllocation({
  masterSubscriptionQuota, buckets = [], membersRaw = [], devices = [], changes = [], quotasMap = new Map(), settings = {}, now = Date.now(),
} = {}) {
  const members = membersRaw.filter((m) => m && (m.active === undefined || m.active));
  const windows = assessQuotaWindows({ quota: masterSubscriptionQuota, changes, devices, members, buckets, now,
    classify: (model) => classifyQuotaPoolForModel(normalizeModelName(model)) });
  const quotaWindows = Object.values(windows).map((w) => w.info);
  const active = members.length > 0 && quotaWindows.length > 0;
  const weekly = ['gemini-weekly', '3p-weekly'].map((key) => windows[key]?.info).filter(Boolean);
  const weeklyWaitingForDevices = weekly.some((w) => w.reason === 'coverage');
  const primary = [...weekly].sort((a, b) => a.remainingPct - b.remainingPct || a.resetAt - b.resetAt)[0];
  const poolSummary = (info) => info ? { ...info, available: true, consumedPct: roundPct(100 - info.remainingPct),
    resetInMs: info.resetAt ? Math.max(0, info.resetAt - now) : null } : { available: false };
  const byMemberId = new Map();
  for (const m of members) {
    const quota = Math.max(0.1, quotasMap.get(m.id)?.quotaPct ?? 100 / members.length);
    const evaluatePool = (poolKey, key) => {
      const w = windows[key];
      if (!w) return { available: false, poolKey };
      const { info, usage } = w;
      const consumed = roundPct(100 - info.remainingPct);
      const basis = info.tokens > 0 ? 'tokens' : 'steps';
      const hasUsage = info[basis] > 0;
      const unattributedEmpty = consumed > 0 && !hasUsage;
      const provisional = Boolean(consumed > 0 && info.status === 'pending');
      const weight = hasUsage ? (usage.get(m.id)?.[basis] || 0) / info[basis] : 0;
      const memberPoolPct = unattributedEmpty ? null : roundPct(consumed * weight);
      const quotaUsedPct = unattributedEmpty ? null : roundPct((memberPoolPct / quota) * 100);
      const status = unattributedEmpty
        ? 'pending'
        : quotaUsedPct >= 100
          ? 'over'
          : quotaUsedPct >= (Number(settings.warnPct) || 80)
            ? 'warn'
            : 'ok';
      return { available: true, poolKey, poolRemainingPct: info.remainingPct, poolConsumedPct: consumed,
        cycleStartMs: info.cycleStartMs, resetAt: info.resetAt, resetInMs: info.resetAt ? Math.max(0, info.resetAt - now) : null,
        memberPoolPct, quotaUsedPct, status, provisional, basis };
    };
    const gemini = evaluatePool('gemini', 'gemini-weekly');
    const thirdParty = evaluatePool('thirdParty', '3p-weekly');
    const ranked = [gemini, thirdParty].filter((p) => p.available).sort((a, b) => (b.quotaUsedPct ?? -1) - (a.quotaUsedPct ?? -1));
    const limiting = ranked.find((p) => p.status === 'over' || p.status === 'warn') || ranked.find((p) => p.status === 'pending') || ranked[0];
    const isPending = !limiting || limiting.status === 'pending';
    const isProvisional = Boolean(isPending || limiting?.provisional || weeklyWaitingForDevices);
    byMemberId.set(m.id, { gemini, thirdParty, limitingPool: limiting?.poolKey ?? null,
      poolUsedPct: isPending ? null : limiting.memberPoolPct, quotaUsedPct: isPending ? null : limiting.quotaUsedPct,
      quotaStatus: isPending ? 'pending' : limiting.status, provisional: isProvisional,
      resetAt: limiting?.resetAt ?? null, resetInMs: limiting?.resetInMs ?? null });
  }
  return { active, quotaWindows, pools: { gemini: poolSummary(windows['gemini-weekly']?.info), thirdParty: poolSummary(windows['3p-weekly']?.info) },
    primaryResetAt: primary?.resetAt ?? null, primaryResetInMs: primary?.resetAt ? Math.max(0, primary.resetAt - now) : null,
    maxPoolConsumedPct: primary ? roundPct(100 - primary.remainingPct) : null, byMemberId };
}

/**
 * Evaluate percentage-first quota status in either:
 * - `'pool'` mode (`poolTotalCredits > 0`): member owns `poolTotalCredits * (quotaPct / 100)` Credits;
 *   `quotaUsedPct` measures how much of their personal slice is consumed (`warn` >= warnPct, `over` >= 100%).
 * - `'relative'` mode (`poolTotalCredits === 0`): compares actual group usage share `sharePct` against
 *   allocated `quotaPct` (`quotaUsedPct = sharePct / quotaPct * 100`).
 *   Avoids false alarms for 1-member groups or negligible group spend (`< $1.00`), and treats `<= 105%` of
 *   allocated share as balanced (`ok`), `105%–125%` as `warn`, and `> 125%` as `over`.
 */
export function evaluateQuotaProgress({
  usedUsd = 0,
  totalUsd = 0,
  quotaPct = 100,
  memberCount = 1,
  poolTotalCredits = 0,
  creditsPerUsd = 100,
  warnPct = 80,
} = {}) {
  const safeQuota = Math.max(0.1, Number(quotaPct) || 100);
  const sharePct = totalUsd > 0 ? roundPct((usedUsd / totalUsd) * 100) : 0;
  const poolCredits = Math.max(0, Number(poolTotalCredits) || 0);
  const rate = Math.max(1, Number(creditsPerUsd) || 100);

  if (poolCredits > 0) {
    const usedCredits = Math.max(0, usedUsd * rate);
    const memberQuotaCredits = poolCredits * (safeQuota / 100);
    const poolUsedPct = roundPct((usedCredits / poolCredits) * 100);
    const quotaUsedPct = memberQuotaCredits > 0 ? roundPct((usedCredits / memberQuotaCredits) * 100) : 0;
    const status = quotaUsedPct >= 100 ? 'over' : quotaUsedPct >= (Number(warnPct) || 80) ? 'warn' : 'ok';
    return {
      quotaMode: 'pool',
      sharePct,
      poolUsedPct,
      quotaUsedPct,
      quotaStatus: status,
      usedCreditsEst: Math.round(usedCredits),
      quotaCredits: Math.round(memberQuotaCredits),
    };
  }

  const quotaUsedPct = totalUsd > 0 ? roundPct((sharePct / safeQuota) * 100) : 0;
  let status = 'ok';
  if (memberCount > 1 && totalUsd >= 1.0) {
    if (quotaUsedPct > 125) status = 'over';
    else if (quotaUsedPct > 105) status = 'warn';
  }
  return {
    quotaMode: 'relative',
    sharePct,
    poolUsedPct: sharePct,
    quotaUsedPct,
    quotaStatus: status,
    usedCreditsEst: Math.round(Math.max(0, usedUsd * rate)),
    quotaCredits: null,
  };
}

export function computeCycleInfo({ now = Date.now(), timezoneOffsetMin = 480, cycleResetDay = 1 } = {}) {
  const offsetMs = (Number(timezoneOffsetMin) || 0) * 60 * 1000;
  const localNow = new Date(now + offsetMs);
  const y = localNow.getUTCFullYear();
  const m = localNow.getUTCMonth();
  const d = localNow.getUTCDate();
  const resetDay = Math.max(1, Math.min(28, Math.floor(Number(cycleResetDay) || 1)));

  let cy = y;
  let cm = m;
  if (d < resetDay) {
    cm -= 1;
    if (cm < 0) {
      cm = 11;
      cy -= 1;
    }
  }
  let ny = cy;
  let nm = cm + 1;
  if (nm > 11) {
    nm = 0;
    ny += 1;
  }

  const cycleStartMs = Date.UTC(cy, cm, resetDay, 0, 0, 0) - offsetMs;
  const nextResetMs = Date.UTC(ny, nm, resetDay, 0, 0, 0) - offsetMs;
  const daysTotal = Math.max(28, Math.round((nextResetMs - cycleStartMs) / DAY_MS));
  const daysElapsedExact = Math.max(0.05, (now - cycleStartMs) / DAY_MS);
  const daysRemainingExact = Math.max(0, (nextResetMs - now) / DAY_MS);
  const daysRemaining = Math.max(0, Math.ceil(daysRemainingExact));
  const nextResetLabel = `${nm + 1}/${resetDay}`;

  return {
    resetDay,
    cycleStartMs,
    nextResetMs,
    nextResetLabel,
    daysTotal,
    daysElapsed: Math.max(1, Math.floor(daysElapsedExact) + 1),
    daysElapsedExact: Math.round(daysElapsedExact * 100) / 100,
    daysRemaining,
    daysRemainingExact: Math.round(daysRemainingExact * 10) / 10,
  };
}

function parseIsoDateParts(raw) {
  const m = String(raw || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2020 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return { y, mo, d, key: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}

function formatLocalDateKey(utcMs, offsetMs) {
  const dt = new Date(utcMs + offsetMs);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function getPeriodWindow(
  period,
  { now = Date.now(), timezoneOffsetMin = 480, cycleResetDay = 1, from = '', to = '' } = {},
) {
  const offsetMs = (Number(timezoneOffsetMin) || 0) * 60 * 1000;
  const localNow = new Date(now + offsetMs);
  const y = localNow.getUTCFullYear();
  const m = localNow.getUTCMonth();
  const d = localNow.getUTCDate();

  const localDayStartUtc = Date.UTC(y, m, d, 0, 0, 0) - offsetMs;
  const dateKey = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  if (period === 'custom' || (from && parseIsoDateParts(from))) {
    const pFrom = parseIsoDateParts(from);
    const pTo = parseIsoDateParts(to) || pFrom;
    if (pFrom && pTo) {
      let startDayUtc = Date.UTC(pFrom.y, pFrom.mo - 1, pFrom.d, 0, 0, 0) - offsetMs;
      let endDayUtc = Date.UTC(pTo.y, pTo.mo - 1, pTo.d, 0, 0, 0) - offsetMs;
      if (startDayUtc > endDayUtc) {
        const tmp = startDayUtc;
        startDayUtc = endDayUtc;
        endDayUtc = tmp;
      }
      // Cap custom window at 366 days
      if (endDayUtc - startDayUtc > 365 * DAY_MS) {
        startDayUtc = endDayUtc - 365 * DAY_MS;
      }
      const endMs = endDayUtc + DAY_MS - 1;
      const fromDate = formatLocalDateKey(startDayUtc, offsetMs);
      const toDate = formatLocalDateKey(endDayUtc, offsetMs);
      const days = Math.max(1, Math.round((endDayUtc - startDayUtc) / DAY_MS) + 1);
      return {
        period: 'custom',
        startMs: startDayUtc,
        endMs,
        fromDate,
        toDate,
        days,
        dateKey,
        windowKey: `custom:${fromDate}..${toDate}`,
      };
    }
  }

  if (period === 'yesterday') {
    const startMs = localDayStartUtc - DAY_MS;
    const endMs = localDayStartUtc - 1;
    const yKey = formatLocalDateKey(startMs, offsetMs);
    return {
      period: 'yesterday',
      startMs,
      endMs,
      fromDate: yKey,
      toDate: yKey,
      days: 1,
      dateKey,
      windowKey: `yesterday:${yKey}`,
    };
  }

  if (period === '7d') {
    // ISO week key for alert deduplication (Monday-start local week)
    const dow = (localNow.getUTCDay() + 6) % 7;
    const weekStartDate = new Date(Date.UTC(y, m, d - dow, 0, 0, 0));
    const weekKey = `${weekStartDate.getUTCFullYear()}-${String(weekStartDate.getUTCMonth() + 1).padStart(2, '0')}-${String(weekStartDate.getUTCDate()).padStart(2, '0')}`;
    const startMs = localDayStartUtc - 6 * DAY_MS;
    return {
      period: '7d',
      startMs,
      endMs: now,
      fromDate: formatLocalDateKey(startMs, offsetMs),
      toDate: dateKey,
      days: 7,
      dateKey,
      weekKey,
      windowKey: `7d:${weekKey}`,
    };
  }

  if (period === '30d') {
    const startMs = localDayStartUtc - 29 * DAY_MS;
    return {
      period: '30d',
      startMs,
      endMs: now,
      fromDate: formatLocalDateKey(startMs, offsetMs),
      toDate: dateKey,
      days: 30,
      dateKey,
      windowKey: `30d:${dateKey}`,
    };
  }

  if (period === 'cycle') {
    const resetDay = Math.max(1, Math.min(28, Math.floor(Number(cycleResetDay) || 1)));
    let cy = y;
    let cm = m;
    if (d < resetDay) {
      cm -= 1;
      if (cm < 0) {
        cm = 11;
        cy -= 1;
      }
    }
    const startMs = Date.UTC(cy, cm, resetDay, 0, 0, 0) - offsetMs;
    const cycleKey = `${cy}-${String(cm + 1).padStart(2, '0')}-${String(resetDay).padStart(2, '0')}`;
    const days = Math.max(1, Math.floor((localDayStartUtc - startMs) / DAY_MS) + 1);
    return {
      period: 'cycle',
      startMs,
      endMs: now,
      fromDate: cycleKey,
      toDate: dateKey,
      days,
      dateKey,
      windowKey: `cycle:${cycleKey}`,
    };
  }

  return {
    period: 'today',
    startMs: localDayStartUtc,
    endMs: now,
    fromDate: dateKey,
    toDate: dateKey,
    days: 1,
    dateKey,
    windowKey: `today:${dateKey}`,
  };
}

export async function loadSettings(db, envDefaults = {}) {
  const rows = await db.all('SELECT key, value FROM settings');
  const merged = { ...DEFAULT_SETTINGS, ...envDefaults };
  for (const row of rows || []) {
    if (!row || !row.key) continue;
    try {
      merged[row.key] = JSON.parse(row.value);
    } catch {
      merged[row.key] = row.value;
    }
  }
  merged.syncIntervalSeconds = clampSyncIntervalSeconds(merged.syncIntervalSeconds);
  return merged;
}

export function resolveMemberCap(member, period, settings) {
  if (period === 'today') {
    return member.daily_cap_usd !== null && member.daily_cap_usd !== undefined
      ? Number(member.daily_cap_usd)
      : Number(settings.defaultDailyCapUsd || 0);
  }
  if (period === '7d') {
    return member.weekly_cap_usd !== null && member.weekly_cap_usd !== undefined
      ? Number(member.weekly_cap_usd)
      : Number(settings.defaultWeeklyCapUsd || 0);
  }
  return member.cycle_cap_usd !== null && member.cycle_cap_usd !== undefined
    ? Number(member.cycle_cap_usd)
    : Number(settings.defaultCycleCapUsd || 0);
}

export function evaluateCapStatus(usedUsd, capUsd, warnPct = 80) {
  if (!capUsd || capUsd <= 0) return { pct: 0, status: 'ok' };
  const pct = Math.round((usedUsd / capUsd) * 1000) / 10;
  if (pct >= 100) return { pct, status: 'over' };
  if (pct >= warnPct) return { pct, status: 'warn' };
  return { pct, status: 'ok' };
}

export async function computeMemberCapsSnapshot(db, member, settings, now = Date.now()) {
  const dailyWin = getPeriodWindow('today', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });
  const weeklyWin = getPeriodWindow('7d', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });
  const cycleWin = getPeriodWindow('cycle', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });

  const earliest = Math.min(dailyWin.startMs, weeklyWin.startMs, cycleWin.startMs);
  const rows = await db.all(
    'SELECT bucket_hour_ms, model, est_usd, input_tokens, output_tokens, cache_read_tokens FROM usage_buckets WHERE member_id = ? AND bucket_hour_ms >= ?',
    [member.id, earliest],
  );

  let dailyUsedUsd = 0;
  let weeklyUsedUsd = 0;
  let cycleUsedUsd = 0;
  for (const r of rows || []) {
    const usd = computeBucketUsdServer(r, settings);
    if (r.bucket_hour_ms >= dailyWin.startMs) dailyUsedUsd += usd;
    if (r.bucket_hour_ms >= weeklyWin.startMs) weeklyUsedUsd += usd;
    if (r.bucket_hour_ms >= cycleWin.startMs) cycleUsedUsd += usd;
  }

  dailyUsedUsd = roundUsd(dailyUsedUsd);
  weeklyUsedUsd = roundUsd(weeklyUsedUsd);
  cycleUsedUsd = roundUsd(cycleUsedUsd);

  const dailyCapUsd = resolveMemberCap(member, 'today', settings);
  const weeklyCapUsd = resolveMemberCap(member, '7d', settings);
  const cycleCapUsd = resolveMemberCap(member, 'cycle', settings);

  const dailyEval = evaluateCapStatus(dailyUsedUsd, dailyCapUsd, settings.warnPct);
  const weeklyEval = evaluateCapStatus(weeklyUsedUsd, weeklyCapUsd, settings.warnPct);
  const cycleEval = evaluateCapStatus(cycleUsedUsd, cycleCapUsd, settings.warnPct);

  const statusOrder = { ok: 0, warn: 1, over: 2 };
  const candidates = [
    { scope: 'daily', status: dailyEval.status, pct: dailyEval.pct },
    { scope: 'weekly', status: weeklyEval.status, pct: weeklyEval.pct },
    { scope: 'cycle', status: cycleEval.status, pct: cycleEval.pct },
  ].sort((a, b) => statusOrder[b.status] - statusOrder[a.status] || b.pct - a.pct);

  const worst = candidates[0] || { scope: null, status: 'ok' };
  const worstStatus = worst.status;
  const capReason = worstStatus === 'ok' ? null : worst.scope;

  return {
    dateKey: dailyWin.dateKey,
    weekKey: weeklyWin.windowKey,
    cycleKey: cycleWin.windowKey,
    dailyUsedUsd,
    dailyCapUsd,
    dailyPct: dailyEval.pct,
    dailyStatus: dailyEval.status,
    weeklyUsedUsd,
    weeklyCapUsd,
    weeklyPct: weeklyEval.pct,
    weeklyStatus: weeklyEval.status,
    cycleUsedUsd,
    cycleCapUsd,
    cyclePct: cycleEval.pct,
    cycleStatus: cycleEval.status,
    capStatus: worstStatus,
    capReason,
  };
}

export async function computeCreditsReconciliation(db, members, settings, cycleInfo = null) {
  const snapshots = await db.all(
    'SELECT id, balance, note, recorded_at FROM credit_snapshots ORDER BY recorded_at DESC LIMIT 12',
  );
  if (!snapshots || snapshots.length === 0) {
    return {
      hasSnapshots: false,
      latest: null,
      previous: null,
      snapshots: [],
      deltaCredits: null,
      reportedUsd: null,
      reportedSteps: null,
      expectedUsdFromDrop: null,
      dailyBurnCredits: null,
      estimatedDaysLeft: null,
      runsOutBeforeReset: false,
      unattributedWarning: false,
      offlineDuringWindow: [],
      zeroReportedOnlineDuringWindow: [],
      mismatchDuringWindow: [],
    };
  }

  const latest = snapshots[0];
  const previous = snapshots[1] || null;
  if (!previous) {
    return {
      hasSnapshots: true,
      latest,
      previous: null,
      snapshots,
      deltaCredits: 0,
      reportedUsd: 0,
      reportedSteps: 0,
      expectedUsdFromDrop: 0,
      dailyBurnCredits: null,
      estimatedDaysLeft: null,
      runsOutBeforeReset: false,
      unattributedWarning: false,
      offlineDuringWindow: [],
      zeroReportedOnlineDuringWindow: [],
      mismatchDuringWindow: [],
    };
  }

  const winStartHour = Math.floor(previous.recorded_at / HOUR_MS) * HOUR_MS;
  const winEndHour = Math.floor(latest.recorded_at / HOUR_MS) * HOUR_MS + HOUR_MS;
  const rawWinBuckets = await db.all(
    'SELECT member_id, model, input_tokens, output_tokens, cache_read_tokens, steps, est_usd FROM usage_buckets WHERE bucket_hour_ms >= ? AND bucket_hour_ms < ?',
    [winStartHour, winEndHour],
  );

  let reportedUsd = 0;
  let reportedSteps = 0;
  const reportedByMember = new Map();
  for (const r of rawWinBuckets || []) {
    const usd = computeBucketUsdServer(r, settings);
    const steps = Number(r.steps) || 0;
    reportedUsd += usd;
    reportedSteps += steps;
    const prev = reportedByMember.get(r.member_id) || { usd: 0, steps: 0 };
    reportedByMember.set(r.member_id, { usd: prev.usd + usd, steps: prev.steps + steps });
  }
  reportedUsd = roundUsd(reportedUsd);

  const deltaCredits = Math.round((Number(previous.balance) - Number(latest.balance)) * 100) / 100;
  const creditsPerUsd = Math.max(1, Number(settings.creditsPerUsd) || 100);
  const expectedUsdFromDrop = deltaCredits > 0 ? roundUsd(deltaCredits / creditsPerUsd) : 0;

  const windowDays = Math.max(0.05, (Number(latest.recorded_at) - Number(previous.recorded_at)) / DAY_MS);
  const dailyBurnCredits = deltaCredits > 0 ? Math.round(deltaCredits / windowDays) : null;
  const latestBalance = Math.max(0, Number(latest.balance) || 0);
  const estimatedDaysLeft =
    dailyBurnCredits && dailyBurnCredits > 0
      ? Math.round((latestBalance / dailyBurnCredits) * 10) / 10
      : null;
  const runsOutBeforeReset = Boolean(
    estimatedDaysLeft !== null &&
      cycleInfo &&
      Number.isFinite(cycleInfo.daysRemainingExact) &&
      estimatedDaysLeft < cycleInfo.daysRemainingExact,
  );

  // Flag unattributed drop when credits clearly decreased (>= 50 credits) yet almost no usage was reported.
  const unattributedWarning =
    deltaCredits >= 50 && (reportedSteps === 0 || (expectedUsdFromDrop >= 0.5 && reportedUsd < expectedUsdFromDrop * 0.25));

  const offlineDuringWindow = (members || [])
    .filter((m) => m.active && (!m.last_seen_at || m.last_seen_at < previous.recorded_at))
    .map((m) => ({ id: m.id, name: m.name, lastSeenAt: m.last_seen_at || null }));

  // Also surface "Ghost Online" members: sent heartbeats during the window yet reported 0 steps / $0
  // (excluding members known to be paused on a non-family Google account, who are surfaced separately).
  const mismatchDuringWindow = (members || [])
    .filter(
      (m) =>
        m.active &&
        m.expected_email_hash &&
        m.last_account_status === 'mismatch' &&
        m.last_seen_at &&
        m.last_seen_at >= previous.recorded_at,
    )
    .map((m) => ({ id: m.id, name: m.name, lastSeenAt: m.last_seen_at || null }));

  const zeroReportedOnlineDuringWindow = (members || [])
    .filter((m) => {
      if (!m.active || !m.last_seen_at || m.last_seen_at < previous.recorded_at) return false;
      if (m.expected_email_hash && m.last_account_status === 'mismatch') return false;
      const rep = reportedByMember.get(m.id);
      return !rep || (rep.steps === 0 && rep.usd === 0);
    })
    .map((m) => ({ id: m.id, name: m.name, lastSeenAt: m.last_seen_at || null }));

  return {
    hasSnapshots: true,
    latest,
    previous,
    snapshots,
    deltaCredits,
    reportedUsd,
    reportedSteps,
    expectedUsdFromDrop,
    dailyBurnCredits,
    estimatedDaysLeft,
    runsOutBeforeReset,
    unattributedWarning,
    offlineDuringWindow,
    zeroReportedOnlineDuringWindow,
    mismatchDuringWindow,
  };
}

export async function buildBoardPayload(
  db,
  { period = 'today', from = '', to = '', source = 'all', envDefaults = {}, now = Date.now() } = {},
) {
  const settings = await loadSettings(db, envDefaults);
  const sourceFilter = ['desktop', 'cli'].includes(source) ? source : 'all';
  const offsetMs = (Number(settings.timezoneOffsetMin) || 0) * 60 * 1000;
  const win = getPeriodWindow(period, {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
    from,
    to,
  });
  const cycleInfo = computeCycleInfo({
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });
  const sevenDaysStart = getPeriodWindow('7d', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  }).startMs;
  const todayStartMs = getPeriodWindow('today', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  }).startMs;

  // Daily trend spans selected custom range (up to 45d), 30d for 30d, cycle start->today for cycle, or 7d.
  let trendStartMs = sevenDaysStart;
  let trendEndDayStartMs = todayStartMs;
  if (win.period === '30d') {
    trendStartMs = win.startMs;
  } else if (win.period === 'cycle') {
    trendStartMs = Math.max(cycleInfo.cycleStartMs, todayStartMs - 30 * DAY_MS);
  } else if (win.period === 'custom') {
    const customEndDay = win.endMs + 1 - DAY_MS;
    trendEndDayStartMs = customEndDay;
    trendStartMs = Math.max(win.startMs, customEndDay - 44 * DAY_MS);
  }
  const trendDaysCount = Math.max(1, Math.min(45, Math.floor((trendEndDayStartMs - trendStartMs) / DAY_MS) + 1));
  const trendEndMs = trendStartMs + trendDaysCount * DAY_MS - 1;

  // Previous comparison window of equal duration for period-over-period delta badge
  let prevStartMs = win.startMs - DAY_MS;
  let prevEndMs = win.startMs - 1;
  let comparisonLabelKey = 'yesterday';
  if (win.period === 'today') {
    prevStartMs = todayStartMs - DAY_MS;
    prevEndMs = todayStartMs - 1;
    comparisonLabelKey = 'yesterday';
  } else if (win.period === 'yesterday') {
    prevStartMs = win.startMs - DAY_MS;
    prevEndMs = win.startMs - 1;
    comparisonLabelKey = 'prevDay';
  } else if (win.period === '7d') {
    prevStartMs = win.startMs - 7 * DAY_MS;
    prevEndMs = win.startMs - 1;
    comparisonLabelKey = 'prev7d';
  } else if (win.period === '30d') {
    prevStartMs = win.startMs - 30 * DAY_MS;
    prevEndMs = win.startMs - 1;
    comparisonLabelKey = 'prev30d';
  } else if (win.period === 'cycle') {
    const span = Math.max(DAY_MS, win.endMs - win.startMs + 1);
    prevStartMs = win.startMs - span;
    prevEndMs = win.startMs - 1;
    comparisonLabelKey = 'prevCycle';
  } else {
    const span = Math.max(DAY_MS, (win.days || 1) * DAY_MS);
    prevStartMs = win.startMs - span;
    prevEndMs = win.startMs - 1;
    comparisonLabelKey = 'prevRange';
  }

  const membersRaw = await db.all(
    'SELECT id, name, role, color, quota_pct, expected_email_hash, email_hint, email_address, last_account_status, daily_cap_usd, weekly_cap_usd, cycle_cap_usd, active, created_at, last_seen_at, last_client_kind, last_client_version FROM members WHERE active = 1 ORDER BY created_at ASC',
  );
  const quotasMap = resolveFamilyQuotas(membersRaw);

  const queryStart = Math.min(win.startMs, trendStartMs, cycleInfo.cycleStartMs, prevStartMs, now - 8 * DAY_MS);
  const queryEnd = Math.max(win.endMs, trendEndMs, prevEndMs, now + HOUR_MS);
  const buckets = await db.all(
    'SELECT member_id, device_id, bucket_hour_ms, source, model, input_tokens, output_tokens, cache_read_tokens, thinking_tokens, steps, est_usd FROM usage_buckets WHERE bucket_hour_ms >= ? AND bucket_hour_ms <= ?',
    [queryStart, queryEnd],
  );

  const byMember = new Map();
  for (const m of membersRaw || []) {
    byMember.set(m.id, {
      id: m.id,
      name: m.name,
      color: m.color || '#2383e2',
      usedUsd: 0,
      inputUsd: 0,
      outputUsd: 0,
      cacheReadUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      thinkingTokens: 0,
      cacheSavedUsd: 0,
      usedTokens: 0,
      steps: 0,
      devices: new Set(),
      models: new Map(),
      sources: { desktop: 0, cli: 0 },
      lastSeenAt: m.last_seen_at || null,
      lastClientKind: m.last_client_kind || null,
      lastClientVersion: m.last_client_version || null,
    });
  }

  // Build 24h timeline slots (exact 00:00..23:00 for single-day yesterday/custom, rolling 24h otherwise)
  const curHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const hourlyMap = new Map();
  if (win.period === 'yesterday' || (win.period === 'custom' && win.days === 1)) {
    for (let i = 0; i < 24; i++) {
      const h = win.startMs + i * HOUR_MS;
      hourlyMap.set(h, { hourMs: h, usd: 0, tokens: 0, steps: 0, _members: new Map() });
    }
  } else {
    for (let i = 23; i >= 0; i--) {
      const h = curHour - i * HOUR_MS;
      hourlyMap.set(h, { hourMs: h, usd: 0, tokens: 0, steps: 0, _members: new Map() });
    }
  }

  // Build daily trend slots
  const dailyTrendMap = new Map();
  for (let i = 0; i < trendDaysCount; i++) {
    const dayUtc = trendStartMs + i * DAY_MS;
    const localD = new Date(dayUtc + offsetMs);
    const label = `${String(localD.getUTCMonth() + 1).padStart(2, '0')}-${String(localD.getUTCDate()).padStart(2, '0')}`;
    dailyTrendMap.set(dayUtc, {
      dayStartMs: dayUtc,
      label,
      usd: 0,
      tokens: 0,
      steps: 0,
      desktopUsd: 0,
      cliUsd: 0,
      _members: new Map(),
    });
  }

  const globalModels = new Map();
  let totalUsd = 0;
  let totalInputUsd = 0;
  let totalOutputUsd = 0;
  let totalCacheReadUsd = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalThinkingTokens = 0;
  let totalCacheSavedUsd = 0;
  let totalTokens = 0;
  let totalSteps = 0;
  let totalDesktopUsd = 0;
  let totalCliUsd = 0;
  let cycleUsedUsd = 0;
  let prevTotalUsd = 0;
  let prevTotalTokens = 0;

  const rateLookupOpts = {
    customPricing: settings.customPricing || null,
    pricingCache: settings.pricingCache || null,
    useLocalSources: false,
  };

  const addSlotMember = (slot, memberObj, usd, tok) => {
    if (!slot || !memberObj || (usd <= 0 && tok <= 0)) return;
    const prev = slot._members.get(memberObj.id) || {
      id: memberObj.id,
      name: memberObj.name,
      color: memberObj.color,
      usd: 0,
      tokens: 0,
    };
    prev.usd = roundUsd(prev.usd + usd);
    prev.tokens += tok;
    slot._members.set(memberObj.id, prev);
  };

  for (const b of buckets || []) {
    const src = b.source === 'cli' ? 'cli' : 'desktop';
    if (sourceFilter !== 'all' && src !== sourceFilter) continue;

    const inHourly = hourlyMap.has(b.bucket_hour_ms);
    const inTrend = b.bucket_hour_ms >= trendStartMs && b.bucket_hour_ms <= trendEndMs;
    const inCycle = b.bucket_hour_ms >= cycleInfo.cycleStartMs;
    const inPrev = b.bucket_hour_ms >= prevStartMs && b.bucket_hour_ms <= prevEndMs;
    const inWin = b.bucket_hour_ms >= win.startMs && b.bucket_hour_ms <= win.endMs;
    if (!inHourly && !inTrend && !inCycle && !inPrev && !inWin) continue;

    const inp = Number(b.input_tokens) || 0;
    const out = Number(b.output_tokens) || 0;
    const cached = Number(b.cache_read_tokens) || 0;
    const thinking = Number(b.thinking_tokens) || 0;
    const tok = inp + out + cached;
    const parts = computeBucketCostParts(b, settings);
    const usd = parts.usd;
    const steps = Number(b.steps) || 0;
    const modName = normalizeModelName(b.model);
    const savedUsd = estimateCacheSavedUsd({ model: modName, cacheRead: cached, ...rateLookupOpts });
    const memberObj = byMember.get(b.member_id) || null;

    if (hourlyMap.has(b.bucket_hour_ms)) {
      const slot = hourlyMap.get(b.bucket_hour_ms);
      slot.usd = roundUsd(slot.usd + usd);
      slot.tokens += tok;
      slot.steps += steps;
      addSlotMember(slot, memberObj, usd, tok);
    }

    if (b.bucket_hour_ms >= trendStartMs && b.bucket_hour_ms <= trendEndMs) {
      const dayIdx = Math.floor((b.bucket_hour_ms - trendStartMs) / DAY_MS);
      const dayKey = trendStartMs + dayIdx * DAY_MS;
      const dSlot = dailyTrendMap.get(dayKey);
      if (dSlot) {
        dSlot.usd = roundUsd(dSlot.usd + usd);
        dSlot.tokens += tok;
        dSlot.steps += steps;
        if (src === 'cli') dSlot.cliUsd = roundUsd(dSlot.cliUsd + usd);
        else dSlot.desktopUsd = roundUsd(dSlot.desktopUsd + usd);
        addSlotMember(dSlot, memberObj, usd, tok);
      }
    }

    if (b.bucket_hour_ms >= cycleInfo.cycleStartMs && memberObj) {
      cycleUsedUsd += usd;
    }

    if (b.bucket_hour_ms >= prevStartMs && b.bucket_hour_ms <= prevEndMs && memberObj) {
      prevTotalUsd += usd;
      prevTotalTokens += tok;
    }

    if (b.bucket_hour_ms < win.startMs || b.bucket_hour_ms > win.endMs) continue;

    if (!memberObj) continue;

    memberObj.usedUsd += usd;
    memberObj.inputUsd += parts.inputUsd;
    memberObj.outputUsd += parts.outputUsd;
    memberObj.cacheReadUsd += parts.cacheReadUsd;
    memberObj.inputTokens += inp;
    memberObj.outputTokens += out;
    memberObj.cacheReadTokens += cached;
    memberObj.thinkingTokens += thinking;
    memberObj.cacheSavedUsd += savedUsd;
    memberObj.usedTokens += tok;
    memberObj.steps += steps;
    memberObj.devices.add(b.device_id);
    if (src === 'cli') {
      memberObj.sources.cli += usd;
      totalCliUsd += usd;
    } else {
      memberObj.sources.desktop += usd;
      totalDesktopUsd += usd;
    }

    memberObj.models.set(modName, roundUsd((memberObj.models.get(modName) || 0) + usd));
    const gm = globalModels.get(modName) || {
      model: modName,
      usd: 0,
      tokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      thinkingTokens: 0,
      steps: 0,
      isEstimated: !isKnownModelRate(modName, rateLookupOpts),
      rate: parts.rate
        ? { input: parts.rate.input, output: parts.rate.output, cacheRead: parts.rate.cacheRead, source: parts.rate.source }
        : null,
    };
    gm.usd = roundUsd(gm.usd + usd);
    gm.tokens += tok;
    gm.inputTokens += inp;
    gm.outputTokens += out;
    gm.cacheReadTokens += cached;
    gm.thinkingTokens += thinking;
    gm.steps += steps;
    globalModels.set(modName, gm);

    totalUsd += usd;
    totalInputUsd += parts.inputUsd;
    totalOutputUsd += parts.outputUsd;
    totalCacheReadUsd += parts.cacheReadUsd;
    totalInputTokens += inp;
    totalOutputTokens += out;
    totalCacheReadTokens += cached;
    totalThinkingTokens += thinking;
    totalCacheSavedUsd += savedUsd;
    totalTokens += tok;
    totalSteps += steps;
  }

  const integritySince = now - 7 * DAY_MS;
  let integrityRows = [];
  try {
    integrityRows = await db.all(
      'SELECT member_id, kind, severity, detected_at FROM integrity_events WHERE detected_at >= ?',
      [integritySince],
    );
  } catch {
    integrityRows = [];
  }
  const integrityByMember = new Map();
  for (const ev of integrityRows || []) {
    integrityByMember.set(ev.member_id, (integrityByMember.get(ev.member_id) || 0) + 1);
  }

  let knownDeviceRows = [];
  try {
    knownDeviceRows = await db.all(
      deviceCoverageSql,
    );
  } catch {
    knownDeviceRows = [];
  }
  const knownDevicesByMember = new Map();
  for (const kd of knownDeviceRows || []) {
    const entry = knownDevicesByMember.get(kd.member_id) || { ids: new Set(), latest: null, list: [] };
    if (kd.device_id) entry.ids.add(kd.device_id);
    if (!entry.latest) entry.latest = kd;
    entry.list.push(kd);
    knownDevicesByMember.set(kd.member_id, entry);
  }

  totalUsd = roundUsd(totalUsd);
  cycleUsedUsd = roundUsd(cycleUsedUsd);
  totalCacheSavedUsd = roundUsd(totalCacheSavedUsd);
  const offlineThresholdMs = Math.max(1, Number(settings.offlineAlertHours) || 48) * HOUR_MS;
  const monthlyPlanCost = Math.max(0, Number(settings.monthlyPlanCost) || 0);
  const monthlyPlanCurrency = ['USD', 'CNY', 'EUR', 'JPY'].includes(String(settings.monthlyPlanCurrency || 'USD').toUpperCase())
    ? String(settings.monthlyPlanCurrency || 'USD').toUpperCase()
    : 'USD';
  const { masterSubscriptionQuota, memberQuotasById } = await loadAllSubscriptionQuotas(db, now, membersRaw);
  const poolTotalCredits = masterSubscriptionQuota.configured ? 0 : Math.max(0, Number(settings.poolTotalCredits) || 0);
  const creditsPerUsd = Math.max(1, Number(settings.creditsPerUsd) || 100);
  const activeMemberCount = (membersRaw || []).length;
  const maskPublicEmail = Boolean(settings.maskPublicEmail);
  const maskPublicIp = Boolean(settings.maskPublicIp);
  const subAlloc =
    poolTotalCredits === 0
      ? computeSubscriptionQuotaAllocation({
          masterSubscriptionQuota,
          buckets,
          membersRaw,
          devices: knownDeviceRows,
          changes: masterSubscriptionQuota.configured ? await db.all('SELECT * FROM quota_pool_changes') : [],
          quotasMap,
          settings,
          now,
        })
      : { active: false, pools: null, primaryResetAt: null, primaryResetInMs: null, maxPoolConsumedPct: null, byMemberId: new Map() };
  const quotaMode = poolTotalCredits > 0 ? 'pool' : subAlloc.active ? 'subscription' : 'relative';

  const members = (membersRaw || []).map((raw) => {
    const agg = byMember.get(raw.id);
    const usedUsd = roundUsd(agg.usedUsd);
    const capUsd = resolveMemberCap(raw, win.period, settings);
    const capEval = evaluateCapStatus(usedUsd, capUsd, settings.warnPct);
    const qAlloc = quotasMap.get(raw.id) || { quotaPct: roundPct(100 / Math.max(1, activeMemberCount)), isAutoQuota: true };
    const qEval = evaluateQuotaProgress({
      usedUsd,
      totalUsd,
      quotaPct: qAlloc.quotaPct,
      memberCount: activeMemberCount,
      poolTotalCredits,
      creditsPerUsd,
      warnPct: settings.warnPct,
    });
    const subMember = quotaMode === 'subscription' ? subAlloc.byMemberId.get(raw.id) || null : null;
    const effectivePoolUsedPct = subMember ? subMember.poolUsedPct : qEval.poolUsedPct;
    const effectiveQuotaUsedPct = subMember ? subMember.quotaUsedPct : qEval.quotaUsedPct;
    const effectiveQuotaStatus = subMember ? subMember.quotaStatus : qEval.quotaStatus;
    const sharePct = qEval.sharePct;
    const isOffline = !agg.lastSeenAt || now - agg.lastSeenAt > offlineThresholdMs;
    const cacheDenom = agg.inputTokens + agg.cacheReadTokens;
    const cacheHitPct = cacheDenom > 0 ? Math.round((agg.cacheReadTokens / cacheDenom) * 1000) / 10 : 0;
    const estPlanSplit = monthlyPlanCost > 0 && totalUsd > 0 ? Math.round((monthlyPlanCost * (usedUsd / totalUsd)) * 100) / 100 : 0;
    const srcTotal = agg.sources.desktop + agg.sources.cli;
    const desktopPct = srcTotal > 0 ? roundPct((agg.sources.desktop / srcTotal) * 100) : 0;
    const cliPct = srcTotal > 0 ? roundPct(Math.max(0, 100 - desktopPct)) : 0;

    const topModels = Array.from(agg.models.entries())
      .map(([model, usd]) => ({
        model,
        usd,
        sharePct: usedUsd > 0 ? roundPct((usd / usedUsd) * 100) : 0,
        isEstimated: !isKnownModelRate(model, rateLookupOpts),
      }))
      .sort((a, b) => b.usd - a.usd)
      .slice(0, 4);

    const knownDev = knownDevicesByMember.get(raw.id) || null;
    const mergedDeviceIds = new Set(agg.devices);
    if (knownDev) {
      for (const did of knownDev.ids) mergedDeviceIds.add(did);
    }
    const latestDev = knownDev?.latest || null;
    const lastDeviceTag = formatShortDeviceTag(latestDev?.device_id);
    const lastDeviceFirstSeenAt = Number(latestDev?.first_seen_at) || null;
    const isNewDevice = Boolean(
      latestDev && mergedDeviceIds.size >= 2 && lastDeviceFirstSeenAt && now - lastDeviceFirstSeenAt <= 24 * HOUR_MS,
    );
    const recentDevices = (knownDev?.list || []).map((kd) => ({
      tag: formatShortDeviceTag(kd.device_id),
      platform: kd.platform || '',
      lastSeenAt: Number(kd.last_seen_at) || null,
      firstSeenAt: Number(kd.first_seen_at) || null,
      usageThroughAt: Number(kd.through_at) || null,
    }));

    return {
      id: raw.id,
      name: raw.name,
      role: raw.role === 'manager' ? 'manager' : 'member',
      color: raw.color || '#2383e2',
      usedUsd,
      inputUsd: roundUsd(agg.inputUsd),
      outputUsd: roundUsd(agg.outputUsd),
      cacheReadUsd: roundUsd(agg.cacheReadUsd),
      usedTokens: agg.usedTokens,
      inputTokens: agg.inputTokens,
      outputTokens: agg.outputTokens,
      cacheReadTokens: agg.cacheReadTokens,
      thinkingTokens: agg.thinkingTokens,
      cacheHitPct,
      cacheSavedUsd: roundUsd(agg.cacheSavedUsd),
      estPlanSplit,
      steps: agg.steps,
      quotaPct: qAlloc.quotaPct,
      isAutoQuota: qAlloc.isAutoQuota,
      poolUsedPct: effectivePoolUsedPct,
      quotaUsedPct: effectiveQuotaUsedPct,
      quotaStatus: effectiveQuotaStatus,
      quotaProvisional: Boolean(subMember?.provisional),
      limitingQuotaPool: subMember ? subMember.limitingPool : null,
      subscriptionUsage: subMember ? { gemini: subMember.gemini, thirdParty: subMember.thirdParty, limitingPool: subMember.limitingPool, provisional: Boolean(subMember.provisional) } : null,
      usedCreditsEst: qEval.usedCreditsEst,
      quotaCredits: qEval.quotaCredits,
      capUsd,
      capPct: capEval.pct,
      capStatus: capEval.status,
      sharePct,
      deviceCount: mergedDeviceIds.size,
      lastDeviceTag,
      lastDeviceFirstSeenAt,
      isNewDevice,
      recentDevices,
      lastPlatform: latestDev?.platform || '',
      lastIp: formatBoardIp(latestDev?.last_ip || '', maskPublicIp),
      lastMaskedIp: formatBoardIp(latestDev?.last_ip || '', maskPublicIp),
      lastCountry: latestDev?.last_country || '',
      lastCity: maskPublicIp ? '' : (latestDev?.last_city || ''),
      sources: {
        desktopUsd: roundUsd(agg.sources.desktop),
        cliUsd: roundUsd(agg.sources.cli),
        desktopPct,
        cliPct,
      },
      topModels,
      lastSeenAt: agg.lastSeenAt,
      lastClientKind: agg.lastClientKind || latestDev?.client_kind || null,
      lastClientVersion: agg.lastClientVersion || latestDev?.client_version || null,
      online: !isOffline,
      accountBound: Boolean(raw.expected_email_hash),
      email: formatBoardEmail(raw.email_address, raw.email_hint, maskPublicEmail),
      emailHint: formatBoardEmail(raw.email_address, raw.email_hint, maskPublicEmail),
      accountStatus: raw.expected_email_hash ? raw.last_account_status || 'unknown' : 'unbound',
      integrityFlags7d: integrityByMember.get(raw.id) || 0,
      subscriptionQuota: (() => {
        const mq = memberQuotasById.get(raw.id);
        if (!mq || !mq.configured) return null;
        return {
          planTier: mq.planTier || '',
          status: mq.status,
          observedAt: mq.observedAt,
          stale: mq.stale,
          gemini: mq.gemini,
          thirdParty: mq.thirdParty,
        };
      })(),
    };
  });

  members.sort((a, b) => b.usedUsd - a.usedUsd || b.usedTokens - a.usedTokens || a.name.localeCompare(b.name));

  const totalCapUsd = roundUsd(members.reduce((sum, m) => sum + (m.capUsd > 0 ? m.capUsd : 0), 0));
  const overCapCount = members.filter((m) => m.capStatus === 'over').length;
  const warnCapCount = members.filter((m) => m.capStatus === 'warn').length;
  const overQuotaCount = members.filter((m) => m.quotaStatus === 'over').length;
  const warnQuotaCount = members.filter((m) => m.quotaStatus === 'warn').length;
  const pendingQuotaCount = members.filter((m) => m.quotaStatus === 'pending').length;
  const onlineCount = members.filter((m) => m.online).length;
  const activeUsedCount = members.filter((m) => m.usedUsd > 0).length;
  const isLowSampleRelative = quotaMode === 'relative' && (totalUsd < 5.0 || activeUsedCount <= 1);

  const modelBreakdown = Array.from(globalModels.values())
    .map((m) => ({
      ...m,
      sharePct: totalUsd > 0 ? Math.round((m.usd / totalUsd) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.usd - a.usd);

  const globalCacheDenom = totalInputTokens + totalCacheReadTokens;
  const globalCacheHitPct = globalCacheDenom > 0 ? Math.round((totalCacheReadTokens / globalCacheDenom) * 1000) / 10 : 0;
  const thinkingShareOfOutPct = totalOutputTokens > 0 ? roundPct((totalThinkingTokens / totalOutputTokens) * 100) : 0;
  const globalSrcTotal = totalDesktopUsd + totalCliUsd;
  const desktopSharePct = globalSrcTotal > 0 ? roundPct((totalDesktopUsd / globalSrcTotal) * 100) : 0;
  const cliSharePct = globalSrcTotal > 0 ? roundPct(Math.max(0, 100 - desktopSharePct)) : 0;

  prevTotalUsd = roundUsd(prevTotalUsd);
  const deltaUsdPct = prevTotalUsd > 0 ? roundPct(((totalUsd - prevTotalUsd) / prevTotalUsd) * 100) : null;
  const deltaTokensPct = prevTotalTokens > 0 ? roundPct(((totalTokens - prevTotalTokens) / prevTotalTokens) * 100) : null;

  const windowDaysForAvg =
    win.period === 'today' ? 1 : win.period === '7d' ? 7 : win.period === '30d' ? 30 : Math.max(1, cycleInfo.daysElapsedExact);
  const dailyAvgUsd = roundUsd(totalUsd / windowDaysForAvg);
  const projectedCycleUsd = roundUsd((cycleUsedUsd / Math.max(0.25, cycleInfo.daysElapsedExact)) * cycleInfo.daysTotal);
  const projectedCyclePoolPct =
    poolTotalCredits > 0 ? roundPct(((projectedCycleUsd * creditsPerUsd) / poolTotalCredits) * 100) : null;

  const creditsReconciliation = await computeCreditsReconciliation(db, membersRaw, settings, cycleInfo);

  const estUsedCredits = Math.round(totalUsd * creditsPerUsd);
  const poolUsedPct =
    poolTotalCredits > 0
      ? roundPct((estUsedCredits / poolTotalCredits) * 100)
      : subAlloc.active
        ? subAlloc.maxPoolConsumedPct
        : null;
  const measuredPoolUsedPct =
    poolTotalCredits > 0 &&
    creditsReconciliation?.latest &&
    Number(creditsReconciliation.latest.balance) <= poolTotalCredits
      ? roundPct(((poolTotalCredits - Math.max(0, Number(creditsReconciliation.latest.balance))) / poolTotalCredits) * 100)
      : null;

  const finalizeSlotMembers = (slot) => {
    const byMem = Array.from(slot._members.values()).sort((a, b) => b.usd - a.usd || b.tokens - a.tokens);
    const { _members, ...rest } = slot;
    return { ...rest, byMember: byMem };
  };

  const hourlyList = Array.from(hourlyMap.values()).map(finalizeSlotMembers);
  const hourlyTotalUsd = hourlyList.reduce((s, h) => s + (Number(h.usd) || 0), 0);
  for (const h of hourlyList) {
    h.sharePct = hourlyTotalUsd > 0 ? roundPct(((Number(h.usd) || 0) / hourlyTotalUsd) * 100) : 0;
    h.poolPct = poolTotalCredits > 0 ? roundPct((((Number(h.usd) || 0) * creditsPerUsd) / poolTotalCredits) * 100) : null;
  }

  const dailyTrendList = Array.from(dailyTrendMap.values()).map(finalizeSlotMembers);
  const trendTotalUsd = dailyTrendList.reduce((s, d) => s + (Number(d.usd) || 0), 0);
  for (const d of dailyTrendList) {
    d.sharePct = trendTotalUsd > 0 ? roundPct(((Number(d.usd) || 0) / trendTotalUsd) * 100) : 0;
    d.poolPct = poolTotalCredits > 0 ? roundPct((((Number(d.usd) || 0) * creditsPerUsd) / poolTotalCredits) * 100) : null;
  }

  const mgrRow = (membersRaw || []).find((m) => m.role === 'manager') || null;
  let publicMasterQuota = masterSubscriptionQuota;
  if (masterSubscriptionQuota && masterSubscriptionQuota.configured) {
    const rawLbl = String(masterSubscriptionQuota.accountLabel || '').trim();
    const unmaskedLbl =
      !maskPublicEmail && mgrRow?.email_address && (!rawLbl || rawLbl === mgrRow.email_hint)
        ? mgrRow.email_address
        : rawLbl;
    const finalLbl = maskPublicEmail ? maskEmailDisplay(unmaskedLbl) : unmaskedLbl;
    publicMasterQuota = {
      ...masterSubscriptionQuota,
      accountLabel: finalLbl,
    };
  }

  return {
    boardTitle: settings.boardTitle,
    period: win.period,
    source: sourceFilter,
    windowStartMs: win.startMs,
    windowEndMs: win.endMs,
    window: {
      startMs: win.startMs,
      endMs: win.endMs,
      fromDate: win.fromDate,
      toDate: win.toDate,
      days: win.days,
    },
    generatedAt: now,
    rules: {
      maxMembers: MAX_FAMILY_MEMBERS,
      quotaMode,
      poolTotalCredits,
      creditsPerUsd,
      defaultDailyCapUsd: Number(settings.defaultDailyCapUsd) || 0,
      defaultWeeklyCapUsd: Number(settings.defaultWeeklyCapUsd) || 0,
      defaultCycleCapUsd: Number(settings.defaultCycleCapUsd) || 0,
      cycleResetDay: Number(settings.cycleResetDay) || 1,
      warnPct: Number(settings.warnPct) || 80,
      offlineAlertHours: Number(settings.offlineAlertHours) || 48,
      timezoneOffsetMin: Number(settings.timezoneOffsetMin) || 480,
      monthlyPlanCost,
      monthlyPlanCurrency,
      pricingSource: settings.pricingCache?.source || 'builtin',
      pricingCount: Object.keys(settings.pricingCache?.rates || {}).length,
      pricingUpdatedAt: settings.pricingCache?.fetchedAt || null,
      maskPublicEmail,
      maskPublicIp,
      minClientVersion: String(settings.minClientVersion || '').trim().replace(/^v/i, ''),
    },
    cycleInfo: {
      ...cycleInfo,
      cycleUsedUsd,
      dailyAvgUsd,
      projectedCycleUsd,
      projectedCyclePoolPct,
    },
    summary: {
      quotaMode,
      poolTotalCredits,
      creditsPerUsd,
      estUsedCredits,
      poolUsedPct,
      measuredPoolUsedPct,
      subscriptionPools: subAlloc.active ? subAlloc.pools : null,
      quotaWindows: subAlloc.quotaWindows || [],
      quotaResetAt: subAlloc.active ? subAlloc.primaryResetAt : null,
      quotaResetInMs: subAlloc.active ? subAlloc.primaryResetInMs : null,
      totalUsd,
      totalCapUsd,
      totalTokens,
      totalSteps,
      memberCount: members.length,
      maxMembers: MAX_FAMILY_MEMBERS,
      onlineCount,
      activeUsedCount,
      isLowSampleRelative,
      warnQuotaCount,
      overQuotaCount,
      pendingQuotaCount,
      warnCapCount,
      overCapCount,
      integrityFlags7d: (integrityRows || []).length,
    },
    comparison: {
      prevTotalUsd,
      prevTotalTokens,
      deltaUsdPct,
      deltaTokensPct,
      labelKey: comparisonLabelKey,
    },
    tokensBreakdown: {
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      cacheReadTokens: totalCacheReadTokens,
      thinkingTokens: totalThinkingTokens,
      thinkingShareOfOutPct,
      inputUsd: roundUsd(totalInputUsd),
      outputUsd: roundUsd(totalOutputUsd),
      cacheReadUsd: roundUsd(totalCacheReadUsd),
      totalTokens,
      cacheHitPct: globalCacheHitPct,
      cacheSavedUsd: totalCacheSavedUsd,
      desktopUsd: roundUsd(totalDesktopUsd),
      cliUsd: roundUsd(totalCliUsd),
      desktopSharePct,
      cliSharePct,
    },
    members,
    hourly: hourlyList,
    dailyTrend: dailyTrendList,
    modelBreakdown,
    creditsReconciliation,
    masterSubscriptionQuota: publicMasterQuota,
  };
}

export async function checkOfflineMembersAndAlert(
  db,
  { envDefaults = {}, now = Date.now(), fetchFn = globalThis.fetch } = {},
) {
  const settings = await loadSettings(db, envDefaults);
  const thresholdHours = Math.max(1, Number(settings.offlineAlertHours) || 48);
  const thresholdMs = thresholdHours * HOUR_MS;
  const dailyWin = getPeriodWindow('today', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });

  const activeMembers = await db.all(
    'SELECT id, name, created_at, last_seen_at FROM members WHERE active = 1 ORDER BY created_at ASC',
  );

  const offlineMembers = [];
  const alertedMembers = [];

  for (const m of activeMembers || []) {
    const refTs = m.last_seen_at || m.created_at || now;
    const elapsedMs = now - refTs;
    if (elapsedMs <= thresholdMs) continue;

    const offlineHours = Math.floor(elapsedMs / HOUR_MS);
    offlineMembers.push({
      id: m.id,
      name: m.name,
      lastSeenAt: m.last_seen_at || null,
      offlineHours,
    });

    const res = await sendDedupedAlert({
      db,
      alertKey: `offline:${m.id}:${dailyWin.dateKey}`,
      kind: 'member.offline',
      title: `[${settings.boardTitle}] 成员采集端离线提醒`,
      message: m.last_seen_at
        ? `${m.name} 已连续 ${offlineHours} 小时未同步用量（超过约定阈值 ${thresholdHours}h），请确认 agy-family 同步服务是否正常运行。`
        : `${m.name} 加入已满 ${offlineHours} 小时但尚未完成首次同步，请确认是否已执行 agy-family join 加入家庭组。`,
      settings,
      payload: { memberId: m.id, memberName: m.name, offlineHours, thresholdHours },
      now,
      fetchFn,
    });
    if (!res.deduped) {
      alertedMembers.push(m.name);
    }
  }

  return {
    checkedAt: now,
    thresholdHours,
    offlineCount: offlineMembers.length,
    offlineMembers,
    alertedMembers,
  };
}

export async function buildMemberDetailPayload(
  db,
  memberId,
  { period = 'today', from = '', to = '', envDefaults = {}, now = Date.now() } = {},
) {
  const member = await db.get(
    'SELECT id, name, role, color, quota_pct, expected_email_hash, email_hint, email_address, last_account_status, daily_cap_usd, weekly_cap_usd, cycle_cap_usd, active, created_at, last_seen_at, last_client_kind, last_client_version FROM members WHERE id = ? AND active = 1',
    [memberId],
  );
  if (!member) return null;

  const settings = await loadSettings(db, envDefaults);
  const maskPublicEmail = Boolean(settings.maskPublicEmail);
  const maskPublicIp = Boolean(settings.maskPublicIp);
  const activeMembers = await db.all(
    'SELECT id, name, role, quota_pct, expected_email_hash, email_address, email_hint, last_account_status, active FROM members WHERE active = 1 ORDER BY created_at ASC',
  );
  const quotasMap = resolveFamilyQuotas(activeMembers);
  const qAlloc = quotasMap.get(member.id) || { quotaPct: roundPct(100 / Math.max(1, activeMembers.length)), isAutoQuota: true };
  const { masterSubscriptionQuota } = await loadAllSubscriptionQuotas(db, now, activeMembers);
  const poolTotalCredits = masterSubscriptionQuota.configured ? 0 : Math.max(0, Number(settings.poolTotalCredits) || 0);
  const creditsPerUsd = Math.max(1, Number(settings.creditsPerUsd) || 100);

  const win = getPeriodWindow(period, {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
    from,
    to,
  });
  const todayWin = getPeriodWindow('today', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });
  const weeklyWin = getPeriodWindow('7d', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });
  const cycleWin = getPeriodWindow('cycle', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });
  const caps = await computeMemberCapsSnapshot(db, member, settings, now);

  // Compute group totals across today / 7d / cycle + selected window for percentage share comparison
  const activeIdSet = new Set((activeMembers || []).map((m) => m.id));
  const earliestGroupWin = Math.min(todayWin.startMs, weeklyWin.startMs, cycleWin.startMs, win.startMs, now - 8 * DAY_MS);
  const latestGroupWin = Math.max(win.endMs, now + HOUR_MS);
  const groupRows = await db.all(
    'SELECT member_id, device_id, bucket_hour_ms, model, input_tokens, output_tokens, cache_read_tokens, steps, est_usd FROM usage_buckets WHERE bucket_hour_ms >= ? AND bucket_hour_ms <= ?',
    [earliestGroupWin, latestGroupWin],
  );
  let groupTodayUsd = 0;
  let groupWeeklyUsd = 0;
  let groupCycleUsd = 0;
  let groupPeriodUsd = 0;
  for (const gr of groupRows || []) {
    if (!activeIdSet.has(gr.member_id)) continue;
    const u = computeBucketUsdServer(gr, settings);
    if (gr.bucket_hour_ms >= todayWin.startMs) groupTodayUsd += u;
    if (gr.bucket_hour_ms >= weeklyWin.startMs) groupWeeklyUsd += u;
    if (gr.bucket_hour_ms >= cycleWin.startMs) groupCycleUsd += u;
    if (gr.bucket_hour_ms >= win.startMs && gr.bucket_hour_ms <= win.endMs) groupPeriodUsd += u;
  }
  groupTodayUsd = roundUsd(groupTodayUsd);
  groupWeeklyUsd = roundUsd(groupWeeklyUsd);
  groupCycleUsd = roundUsd(groupCycleUsd);
  groupPeriodUsd = roundUsd(groupPeriodUsd);

  const offsetMs = (Number(settings.timezoneOffsetMin) || 0) * 60 * 1000;
  const sevenDaysStart = weeklyWin.startMs;
  const queryStart = Math.min(win.startMs, sevenDaysStart, now - 24 * HOUR_MS);

  const rows = await db.all(
    'SELECT device_id, bucket_hour_ms, source, model, input_tokens, output_tokens, cache_read_tokens, thinking_tokens, steps, est_usd, updated_at FROM usage_buckets WHERE member_id = ? AND bucket_hour_ms >= ? AND bucket_hour_ms <= ?',
    [member.id, queryStart, latestGroupWin],
  );

  const curHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const hourlyMap = new Map();
  for (let i = 23; i >= 0; i--) {
    const h = curHour - i * HOUR_MS;
    hourlyMap.set(h, { hourMs: h, usd: 0, tokens: 0, steps: 0 });
  }

  const dailyMap = new Map();
  for (let i = 6; i >= 0; i--) {
    const dayUtc = sevenDaysStart + (6 - i) * DAY_MS;
    const localD = new Date(dayUtc + offsetMs);
    const label = `${String(localD.getUTCMonth() + 1).padStart(2, '0')}-${String(localD.getUTCDate()).padStart(2, '0')}`;
    dailyMap.set(dayUtc, { dayStartMs: dayUtc, label, usd: 0, tokens: 0, steps: 0 });
  }

  const models = new Map();
  const deviceMap = new Map();
  const sources = { desktopUsd: 0, cliUsd: 0 };
  let periodUsd = 0;
  let periodInputUsd = 0;
  let periodOutputUsd = 0;
  let periodCacheReadUsd = 0;
  let periodInputTokens = 0;
  let periodOutputTokens = 0;
  let periodCacheReadTokens = 0;
  let periodThinkingTokens = 0;
  let periodCacheSavedUsd = 0;
  let periodTokens = 0;
  let periodSteps = 0;

  const detailRateOpts = {
    customPricing: settings.customPricing || null,
    pricingCache: settings.pricingCache || null,
    useLocalSources: false,
  };

  for (const b of rows || []) {
    const inp = Number(b.input_tokens) || 0;
    const out = Number(b.output_tokens) || 0;
    const cached = Number(b.cache_read_tokens) || 0;
    const thinking = Number(b.thinking_tokens) || 0;
    const tok = inp + out + cached;
    const parts = computeBucketCostParts(b, settings);
    const usd = parts.usd;
    const steps = Number(b.steps) || 0;
    const modName = normalizeModelName(b.model);
    const savedUsd = estimateCacheSavedUsd({ model: modName, cacheRead: cached, ...detailRateOpts });

    if (hourlyMap.has(b.bucket_hour_ms)) {
      const slot = hourlyMap.get(b.bucket_hour_ms);
      slot.usd = roundUsd(slot.usd + usd);
      slot.tokens += tok;
      slot.steps += steps;
    }

    if (b.bucket_hour_ms >= sevenDaysStart) {
      const dayIdx = Math.floor((b.bucket_hour_ms - sevenDaysStart) / DAY_MS);
      const dayKey = sevenDaysStart + dayIdx * DAY_MS;
      if (dailyMap.has(dayKey)) {
        const dSlot = dailyMap.get(dayKey);
        dSlot.usd = roundUsd(dSlot.usd + usd);
        dSlot.tokens += tok;
        dSlot.steps += steps;
      }
    }

    if (b.bucket_hour_ms < win.startMs || b.bucket_hour_ms > win.endMs) continue;
    const devId = String(b.device_id || 'unknown');
    const dev = deviceMap.get(devId) || {
      deviceId: devId,
      desktopUsd: 0,
      cliUsd: 0,
      totalUsd: 0,
      tokens: 0,
      steps: 0,
      lastUpdatedAt: 0,
    };
    if (b.source === 'cli') {
      sources.cliUsd = roundUsd(sources.cliUsd + usd);
      dev.cliUsd = roundUsd(dev.cliUsd + usd);
    } else {
      sources.desktopUsd = roundUsd(sources.desktopUsd + usd);
      dev.desktopUsd = roundUsd(dev.desktopUsd + usd);
    }
    dev.totalUsd = roundUsd(dev.totalUsd + usd);
    dev.tokens += tok;
    dev.steps += steps;
    dev.lastUpdatedAt = Math.max(dev.lastUpdatedAt, Number(b.updated_at) || b.bucket_hour_ms);
    deviceMap.set(devId, dev);

    periodUsd = roundUsd(periodUsd + usd);
    periodInputUsd += parts.inputUsd;
    periodOutputUsd += parts.outputUsd;
    periodCacheReadUsd += parts.cacheReadUsd;
    periodInputTokens += inp;
    periodOutputTokens += out;
    periodCacheReadTokens += cached;
    periodThinkingTokens += thinking;
    periodCacheSavedUsd = roundUsd(periodCacheSavedUsd + savedUsd);
    periodTokens += tok;
    periodSteps += steps;

    const prev = models.get(modName) || {
      model: modName,
      usd: 0,
      tokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      thinkingTokens: 0,
      steps: 0,
      isEstimated: !isKnownModelRate(modName, detailRateOpts),
      rate: parts.rate
        ? { input: parts.rate.input, output: parts.rate.output, cacheRead: parts.rate.cacheRead, source: parts.rate.source }
        : null,
    };
    prev.usd = roundUsd(prev.usd + usd);
    prev.tokens += tok;
    prev.inputTokens += inp;
    prev.outputTokens += out;
    prev.cacheReadTokens += cached;
    prev.thinkingTokens += thinking;
    prev.steps += steps;
    models.set(modName, prev);
  }

  const modelBreakdown = Array.from(models.values())
    .map((m) => ({
      ...m,
      sharePct: periodUsd > 0 ? Math.round((m.usd / periodUsd) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.usd - a.usd);

  const allDevices = await db.all(deviceCoverageSql);
  const knownDeviceMap = new Map();
  for (const kd of allDevices.filter((d) => d.member_id === member.id)) {
    knownDeviceMap.set(kd.device_id, kd);
    if (!deviceMap.has(kd.device_id)) {
      deviceMap.set(kd.device_id, {
        deviceId: kd.device_id,
        desktopUsd: 0,
        cliUsd: 0,
        totalUsd: 0,
        tokens: 0,
        steps: 0,
        lastUpdatedAt: Number(kd.last_seen_at) || 0,
      });
    }
  }

  const devices = Array.from(deviceMap.values())
    .map((d) => {
      const meta = knownDeviceMap.get(d.deviceId) || null;
      const tag = formatShortDeviceTag(d.deviceId);
      return {
        ...d,
        deviceId: tag,
        deviceTag: tag,
        usageThroughAt: Number(meta?.through_at) || null,
        platform: meta?.platform || '',
        clientKind: meta?.client_kind || '',
        clientVersion: meta?.client_version || '',
        ip: formatBoardIp(meta?.last_ip || '', maskPublicIp),
        maskedIp: formatBoardIp(meta?.last_ip || '', maskPublicIp),
        country: meta?.last_country || '',
        city: maskPublicIp ? '' : (meta?.last_city || ''),
        lastUpdatedAt: Math.max(Number(d.lastUpdatedAt) || 0, Number(meta?.last_seen_at) || 0),
        sharePct: periodUsd > 0 ? roundPct((d.totalUsd / periodUsd) * 100) : 0,
      };
    })
    .sort((a, b) => b.totalUsd - a.totalUsd || b.lastUpdatedAt - a.lastUpdatedAt);
  const srcTotal = sources.desktopUsd + sources.cliUsd;
  sources.desktopPct = srcTotal > 0 ? roundPct((sources.desktopUsd / srcTotal) * 100) : 0;
  sources.cliPct = srcTotal > 0 ? roundPct(Math.max(0, 100 - sources.desktopPct)) : 0;

  const daily7dList = Array.from(dailyMap.values());
  const daily7dTotalUsd = daily7dList.reduce((s, d) => s + (Number(d.usd) || 0), 0);
  for (const d of daily7dList) {
    d.sharePct = daily7dTotalUsd > 0 ? roundPct(((Number(d.usd) || 0) / daily7dTotalUsd) * 100) : 0;
  }

  const subAllocDetail =
    poolTotalCredits === 0
      ? computeSubscriptionQuotaAllocation({
          masterSubscriptionQuota,
          buckets: groupRows,
          membersRaw: activeMembers,
          devices: allDevices,
          changes: masterSubscriptionQuota.configured ? await db.all('SELECT * FROM quota_pool_changes') : [],
          quotasMap,
          settings,
          now,
        })
      : { active: false, byMemberId: new Map() };
  const subDetailMember = subAllocDetail.active ? subAllocDetail.byMemberId.get(member.id) || null : null;

  const evalCommon = {
    quotaPct: qAlloc.quotaPct,
    memberCount: activeMembers.length,
    poolTotalCredits,
    creditsPerUsd,
    warnPct: settings.warnPct,
  };
  const quota = {
    quotaMode: poolTotalCredits > 0 ? 'pool' : subAllocDetail.active ? 'subscription' : 'relative',
    quotaPct: qAlloc.quotaPct,
    isAutoQuota: qAlloc.isAutoQuota,
    poolTotalCredits,
    ...(subDetailMember ? { subscription: subDetailMember } : {}),
    period: evaluateQuotaProgress({ usedUsd: periodUsd, totalUsd: groupPeriodUsd, ...evalCommon }),
    today: evaluateQuotaProgress({ usedUsd: caps.dailyUsedUsd, totalUsd: groupTodayUsd, ...evalCommon }),
    weekly: evaluateQuotaProgress({ usedUsd: caps.weeklyUsedUsd, totalUsd: groupWeeklyUsd, ...evalCommon }),
    cycle: evaluateQuotaProgress({ usedUsd: caps.cycleUsedUsd, totalUsd: groupCycleUsd, ...evalCommon }),
  };

  const cacheDenom = periodInputTokens + periodCacheReadTokens;
  const cacheHitPct = cacheDenom > 0 ? Math.round((periodCacheReadTokens / cacheDenom) * 1000) / 10 : 0;

  let recentIntegrityEvents = [];
  try {
    recentIntegrityEvents = await db.all(
      'SELECT id, kind, severity, summary, detected_at FROM integrity_events WHERE member_id = ? ORDER BY detected_at DESC LIMIT 5',
      [member.id],
    );
  } catch {
    recentIntegrityEvents = [];
  }

  const offlineThresholdMs = Math.max(1, Number(settings.offlineAlertHours) || 48) * HOUR_MS;
  const online = Boolean(member.last_seen_at && now - member.last_seen_at <= offlineThresholdMs);

  return {
    id: member.id,
    name: member.name,
    role: member.role === 'manager' ? 'manager' : 'member',
    color: member.color || '#2383e2',
    period: win.period,
    online,
    accountBound: Boolean(member.expected_email_hash),
    email: formatBoardEmail(member.email_address, member.email_hint, maskPublicEmail),
    emailHint: formatBoardEmail(member.email_address, member.email_hint, maskPublicEmail),
    accountStatus: member.expected_email_hash ? member.last_account_status || 'unknown' : 'unbound',
    lastSeenAt: member.last_seen_at || null,
    lastClientKind: member.last_client_kind || null,
    lastClientVersion: member.last_client_version || null,
    deviceCount: devices.length,
    devices,
    periodUsd,
    periodTokens,
    periodSteps,
    tokensBreakdown: {
      inputTokens: periodInputTokens,
      outputTokens: periodOutputTokens,
      cacheReadTokens: periodCacheReadTokens,
      thinkingTokens: periodThinkingTokens,
      thinkingShareOfOutPct: periodOutputTokens > 0 ? roundPct((periodThinkingTokens / periodOutputTokens) * 100) : 0,
      inputUsd: roundUsd(periodInputUsd),
      outputUsd: roundUsd(periodOutputUsd),
      cacheReadUsd: roundUsd(periodCacheReadUsd),
      totalTokens: periodTokens,
      cacheHitPct,
      cacheSavedUsd: periodCacheSavedUsd,
    },
    sources,
    quota,
    caps,
    hourly: Array.from(hourlyMap.values()),
    daily7d: daily7dList,
    modelBreakdown,
    recentIntegrityEvents,
  };
}

function csvCell(val) {
  let s = String(val ?? '');
  // Neutralize Excel / Sheets formula injection (DDE / = + - @ prefixes)
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
  return s;
}

export function buildBoardCsv(board) {
  const hasPlanSplit = Number(board.rules?.monthlyPlanCost || 0) > 0;
  const cur = board.rules?.monthlyPlanCurrency || 'USD';
  const header = [
    'Member',
    'Online',
    'Account Status',
    'Period',
    'Share %',
    'Quota Share %',
    'Quota Used %',
    'Quota Status',
    'Est. USD',
    'Cap USD',
    'Cap %',
    'Cap Status',
    'Tokens',
    'Steps',
    'Desktop IDE USD',
    'CLI USD',
    'Devices',
    'Top Models',
    'Cache Hit %',
    ...(hasPlanSplit ? [`Plan Split (${cur})`] : []),
  ];
  const lines = [header.map(csvCell).join(',')];
  for (const m of board.members || []) {
    const modelsStr = (m.topModels || [])
      .map((x) => `${x.model} (${x.sharePct !== undefined ? `${x.sharePct}%` : `$${Number(x.usd).toFixed(2)}`})`)
      .join('; ');
    lines.push(
      [
        m.name,
        m.online ? 'online' : 'offline',
        m.accountStatus || 'unbound',
        board.period,
        Number(m.sharePct || 0).toFixed(1),
        Number(m.quotaPct || 0).toFixed(1),
        m.quotaStatus === 'pending' ? '' : Number(m.quotaUsedPct || 0).toFixed(1),
        m.quotaStatus || 'ok',
        Number(m.usedUsd || 0).toFixed(4),
        Number(m.capUsd || 0).toFixed(2),
        Number(m.capPct || 0).toFixed(1),
        m.capStatus,
        m.usedTokens || 0,
        m.steps || 0,
        Number(m.sources?.desktopUsd || 0).toFixed(4),
        Number(m.sources?.cliUsd || 0).toFixed(4),
        m.deviceCount || 0,
        modelsStr,
        Number(m.cacheHitPct || 0).toFixed(1),
        ...(hasPlanSplit ? [Number(m.estPlanSplit || 0).toFixed(2)] : []),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export async function buildAdminAuditDiagnostics(
  db,
  { members = [], settings = {}, masterSubscriptionQuota = null, integrityEvents = [], now = Date.now() } = {},
) {
  const activeMembers = (members || []).filter((m) => m && m.active);
  const offlineThresholdMs = Math.max(1, Number(settings.offlineAlertHours) || 48) * HOUR_MS;
  const recentActiveMs = 24 * HOUR_MS;

  const gResetAt = masterSubscriptionQuota?.gemini?.weeklyResetAt ? Number(masterSubscriptionQuota.gemini.weeklyResetAt) : null;
  const tpResetAt = masterSubscriptionQuota?.thirdParty?.weeklyResetAt ? Number(masterSubscriptionQuota.thirdParty.weeklyResetAt) : null;
  const gCycleStart = gResetAt && gResetAt > now ? gResetAt - 7 * DAY_MS : now - 7 * DAY_MS;
  const tpCycleStart = tpResetAt && tpResetAt > now ? tpResetAt - 7 * DAY_MS : now - 7 * DAY_MS;
  const earliestStart = Math.min(gCycleStart, tpCycleStart, now - 7 * DAY_MS);

  let rows = [];
  try {
    rows = await db.all(
      'SELECT member_id, device_id, bucket_hour_ms, model, input_tokens, output_tokens, cache_read_tokens, steps, est_usd FROM usage_buckets WHERE bucket_hour_ms >= ? AND bucket_hour_ms <= ?',
      [earliestStart, now + HOUR_MS],
    );
  } catch {
    rows = [];
  }

  const memberStats = new Map();
  for (const m of activeMembers) {
    memberStats.set(m.id, { geminiUsd: 0, thirdPartyUsd: 0, totalUsd: 0, steps: 0, tokens: 0 });
  }
  let cycleGeminiUsd = 0;
  let cycleThirdPartyUsd = 0;
  for (const r of rows || []) {
    const ms = memberStats.get(r.member_id);
    if (!ms) continue;
    const usd = computeBucketUsdServer(r, settings);
    const tok = (Number(r.input_tokens) || 0) + (Number(r.output_tokens) || 0) + (Number(r.cache_read_tokens) || 0);
    const steps = Number(r.steps) || 0;
    const pool = classifyQuotaPoolForModel(r.model);
    if (pool === 'thirdParty') {
      if (r.bucket_hour_ms >= tpCycleStart) {
        ms.thirdPartyUsd += usd;
        cycleThirdPartyUsd += usd;
      }
    } else if (pool === 'gemini' && r.bucket_hour_ms >= gCycleStart) {
      ms.geminiUsd += usd;
      cycleGeminiUsd += usd;
    }
    if (r.bucket_hour_ms >= now - 7 * DAY_MS) {
      ms.totalUsd += usd;
      ms.steps += steps;
      ms.tokens += tok;
    }
  }

  const pools = [];
  const evalPoolCoverage = (key, labelZh, labelEn, fam, reportedUsd) => {
    if (!fam || fam.weeklyPct === null || fam.weeklyPct === undefined) return;
    const remainingPct = roundPct(Number(fam.weeklyPct));
    const consumedPct = roundPct(Math.max(0, 100 - remainingPct));
    const expectedFloorUsd = consumedPct >= 15 ? roundUsd(Math.max(1.0, consumedPct * 0.06)) : 0;
    const gapWarning = Boolean(consumedPct >= 20 && reportedUsd < expectedFloorUsd);
    pools.push({
      key,
      labelZh,
      labelEn,
      remainingPct,
      consumedPct,
      resetAt: fam.weeklyResetAt || null,
      reportedUsd: roundUsd(reportedUsd),
      expectedFloorUsd,
      gapWarning,
    });
  };
  if (masterSubscriptionQuota?.configured) {
    evalPoolCoverage('gemini', 'Gemini 周池', 'Gemini Weekly', masterSubscriptionQuota.gemini, cycleGeminiUsd);
    evalPoolCoverage('thirdParty', 'Claude 周池', 'Claude Weekly', masterSubscriptionQuota.thirdParty, cycleThirdPartyUsd);
  }
  const hasAnyPoolDrop = pools.some((p) => p.consumedPct >= 10);
  const hasGapWarning = pools.some((p) => p.gapWarning);

  const flags7dByMember = new Map();
  const flagCutoff = now - 7 * DAY_MS;
  for (const ev of integrityEvents || []) {
    if (!ev || !ev.member_id || Number(ev.detected_at || 0) < flagCutoff) continue;
    flags7dByMember.set(ev.member_id, (flags7dByMember.get(ev.member_id) || 0) + 1);
  }

  // Multi-drop time-slice intersection correlation over the past 14 days (max 30 snapshots).
  let dropSnapRows = [];
  try {
    dropSnapRows =
      (await db.all(
        'SELECT id, pool, mode, drop_pct, remaining_pct, reported_usd, member_states_json, detected_at FROM quota_drop_snapshots WHERE detected_at >= ? ORDER BY detected_at DESC LIMIT 30',
        [now - 14 * DAY_MS],
      )) || [];
  } catch {
    dropSnapRows = [];
  }
  const dropCorrByMember = new Map();
  const recentSnapshots = [];
  for (const snap of dropSnapRows) {
    let states = [];
    try {
      const parsed = JSON.parse(snap.member_states_json || '[]');
      if (Array.isArray(parsed)) states = parsed;
    } catch {
      states = [];
    }
    if (recentSnapshots.length < 5) {
      recentSnapshots.push({
        id: snap.id,
        pool: snap.pool,
        mode: snap.mode,
        dropPct: Number(snap.drop_pct) || 0,
        remainingPct: Number(snap.remaining_pct) || 0,
        reportedUsd: Number(snap.reported_usd) || 0,
        detectedAt: Number(snap.detected_at) || 0,
        suspectNames: states.filter((s) => s && s.state !== 'reported').map((s) => s.name),
      });
    }
    for (const stItem of states) {
      if (!stItem || !stItem.id) continue;
      const rec = dropCorrByMember.get(stItem.id) || { hits: 0, total: 0, mismatch: 0, ghost: 0, offline: 0, reported: 0 };
      rec.total += 1;
      if (stItem.state === 'mismatch') {
        rec.hits += 1;
        rec.mismatch += 1;
      } else if (stItem.state === 'ghost') {
        rec.hits += 1;
        rec.ghost += 1;
      } else if (stItem.state === 'offline') {
        rec.hits += 1;
        rec.offline += 1;
      } else {
        rec.reported += 1;
      }
      dropCorrByMember.set(stItem.id, rec);
    }
  }
  const totalDropSnapshots = dropSnapRows.length;

  const memberAudit = activeMembers.map((m) => {
    const st = memberStats.get(m.id) || { geminiUsd: 0, thirdPartyUsd: 0, totalUsd: 0, steps: 0, tokens: 0 };
    const lastSeen = Number(m.last_seen_at) || 0;
    const neverSynced = !lastSeen;
    const offlineMs = lastSeen ? Math.max(0, now - lastSeen) : null;
    const isOffline = neverSynced || offlineMs > offlineThresholdMs;
    const isRecentlyOnline = Boolean(lastSeen && offlineMs <= recentActiveMs);
    const isMismatch = Boolean(m.expected_email_hash && m.last_account_status === 'mismatch');
    const flags7d = flags7dByMember.get(m.id) || 0;
    const cycleUsd = roundUsd(st.geminiUsd + st.thirdPartyUsd);
    const dCorr = dropCorrByMember.get(m.id) || { hits: 0, total: 0, mismatch: 0, ghost: 0, offline: 0, reported: 0 };
    const dropCorrelationPct = dCorr.total > 0 ? Math.round((dCorr.hits / dCorr.total) * 100) : 0;

    let status = 'ok';
    let riskScore = flags7d * 30;
    let statusLabelZh = '正常上报';
    let statusLabelEn = 'Healthy';
    let reasonZh = cycleUsd > 0 ? `本轮已上报 $${cycleUsd.toFixed(2)}（${st.steps} 轮）` : '同步正常，本轮暂未产生用量';
    let reasonEn = cycleUsd > 0 ? `Reported $${cycleUsd.toFixed(2)} (${st.steps} steps)` : 'Synced, no usage yet';

    if (flags7d > 0) {
      status = 'alert';
      riskScore += 50;
      statusLabelZh = `近 7 天 ${flags7d} 条风险`;
      statusLabelEn = `${flags7d} alert(s) 7d`;
    }
    if (isMismatch) {
      status = flags7d > 0 ? 'alert' : 'mismatch';
      riskScore += hasGapWarning ? 45 : 20;
      statusLabelZh = '切号暂停 (mismatch)';
      statusLabelEn = 'Account mismatch';
      reasonZh = '客户端当前声称处于非家庭号，用量已暂停上报；若共享池同时掉额，请核实对方实际登录账号';
      reasonEn = 'Sync paused on non-family account; verify active account if shared pool is draining';
    } else if (neverSynced) {
      status = flags7d > 0 ? 'alert' : 'offline';
      riskScore += hasAnyPoolDrop ? 35 : 15;
      statusLabelZh = '从未同步';
      statusLabelEn = 'Never synced';
      reasonZh = '已分配席位但尚未接入同步端，若在用家庭组额度将无法归因';
      reasonEn = 'Invited seat has never synced; usage from this member will be unattributed';
    } else if (isOffline) {
      status = flags7d > 0 ? 'alert' : 'offline';
      riskScore += hasAnyPoolDrop ? 30 : 10;
      const hrs = Math.max(1, Math.floor(offlineMs / HOUR_MS));
      statusLabelZh = `离线 ${hrs}h`;
      statusLabelEn = `Offline ${hrs}h`;
      reasonZh = `已超过 ${hrs} 小时未上报，可能关闭了 hook 或换到未装同步端的设备`;
      reasonEn = `No sync for ${hrs}h; hook may be disabled or using an unenrolled device`;
    } else if (isRecentlyOnline && cycleUsd < 0.01 && hasGapWarning) {
      status = flags7d > 0 ? 'alert' : 'ghost';
      riskScore += 40;
      statusLabelZh = '在线但 0 上报';
      statusLabelEn = 'Online · $0 reported';
      reasonZh = '近期有心跳在线，但本轮周池缺口期间上报 $0，需重点核查';
      reasonEn = 'Active heartbeats online but $0 reported while shared pool has an unattributed gap';
    }

    // Boost suspect ranking when this member repeatedly coincides with unattributed quota drops.
    if (totalDropSnapshots >= 2 && dCorr.hits >= 2 && dropCorrelationPct >= 60) {
      riskScore += Math.round(dropCorrelationPct * 0.4);
      if (status === 'ok') {
        status = 'ghost';
        statusLabelZh = `掉额高重合 (${dCorr.hits}/${dCorr.total})`;
        statusLabelEn = `High drop overlap (${dCorr.hits}/${dCorr.total})`;
      }
      const corrNoteZh = `近 14 天 ${dCorr.total} 次未归因掉额中重合 ${dCorr.hits} 次（${dropCorrelationPct}%）`;
      const corrNoteEn = `Overlapped ${dCorr.hits}/${dCorr.total} (${dropCorrelationPct}%) unattributed drops in 14d`;
      reasonZh = reasonZh ? `${reasonZh}；${corrNoteZh}` : corrNoteZh;
      reasonEn = reasonEn ? `${reasonEn}; ${corrNoteEn}` : corrNoteEn;
    }

    return {
      id: m.id,
      name: m.name,
      role: m.role === 'manager' ? 'manager' : 'member',
      status,
      statusLabelZh,
      statusLabelEn,
      reasonZh,
      reasonEn,
      riskScore,
      cycleUsd,
      cycleSteps: st.steps,
      lastSeenAt: lastSeen || null,
      clientVersion: m.last_client_version || '',
      deviceCount: Array.isArray(m.devices) ? m.devices.length : 0,
      integrityFlags7d: flags7d,
      dropHits: dCorr.hits,
      dropTotal: dCorr.total,
      dropCorrelationPct,
      dropBreakdown: {
        mismatch: dCorr.mismatch,
        ghost: dCorr.ghost,
        offline: dCorr.offline,
        reported: dCorr.reported,
      },
    };
  });

  memberAudit.sort((a, b) => b.riskScore - a.riskScore || b.dropCorrelationPct - a.dropCorrelationPct || a.cycleUsd - b.cycleUsd || a.name.localeCompare(b.name));

  return {
    hasGapWarning,
    suspectCount: memberAudit.filter((m) => m.riskScore > 0).length,
    pools,
    members: memberAudit,
    dropCorrelation: {
      windowDays: 14,
      totalSnapshots: totalDropSnapshots,
      recentSnapshots,
    },
  };
}
