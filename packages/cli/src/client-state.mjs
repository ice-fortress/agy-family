// State shared by terminal and slash-command joins and syncs.
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  bucketKey, decodeInviteInput, fetchMemberIdentity, getOrCreateSharedDeviceId,
  normalizeSha256Hex, pushSyncPayload, sameBoardUrl,
} from '../../core/src/index.mjs';

import { cancelPendingSync, pendingScope } from './pending-sync.mjs';

export function clientConfigDir(home = homedir()) {
  return join(home, '.config', 'agy-family');
}

export function writeJsonAtomic(filePath, data, mode = undefined) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: mode ? 0o700 : undefined });
  if (mode && dir.endsWith(join('.config', 'agy-family'))) {
    try {
      chmodSync(dir, 0o700);
    } catch {
      // Ignore chmod failures on non-POSIX systems.
    }
  }
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, mode ? { encoding: 'utf8', mode } : 'utf8');
  if (mode) {
    try {
      chmodSync(tmpPath, mode);
    } catch {
      // Ignore chmod failures on non-POSIX systems.
    }
  }
  try {
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // Ignore temp cleanup failure.
    }
    throw err;
  }
}

export function readJsonSafe(filePath) {
  try {
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

// Resolve the invite against the board before changing credentials or sending usage.
// Invite URLs issued by older versions do not contain a stable member ID.
export async function joinFamilyBoard(rawInvite, { home = homedir(), now = Date.now(), fetchFn = globalThis.fetch } = {}) {
  const invite = decodeInviteInput(rawInvite);
  const dir = clientConfigDir(home);
  const cfgPath = join(dir, 'client.json');
  const ledgerPath = join(dir, 'account-ledger.json');
  const prev = readJsonSafe(cfgPath) || {};
  const deviceId = getOrCreateSharedDeviceId({ home, fallbackId: prev.deviceId });
  const identity = await fetchMemberIdentity({ ...invite, deviceId, fetchFn });
  const sameBoard = sameBoardUrl(prev.url, invite.url);
  let previousId = prev.memberId;
  if (sameBoard && !previousId && existsSync(ledgerPath)) {
    // A legacy config may predate the first confirmed sync. Keep its ledger intact
    // if the previous identity cannot be verified.
    previousId = prev.token === invite.token ? identity.memberId
      : (await fetchMemberIdentity({ url: prev.url, token: prev.token, deviceId, fetchFn })).memberId;
  }
  const sameMember = sameBoard && previousId === identity.memberId;
  const previousBinding = normalizeSha256Hex(prev.expectedEmailHash || readJsonSafe(ledgerPath)?.expectedEmailHash);
  const next = {
    deviceId, url: invite.url, token: invite.token, ...identity,
    viewKey: invite.viewKey || (sameMember ? prev.viewKey : '') || '',
    boardTitle: invite.boardTitle || (sameBoard ? prev.boardTitle : '') || '',
    joinedAt: now,
    syncScope: sameMember && previousBinding === identity.expectedEmailHash ? pendingScope(prev) : randomBytes(16).toString('hex'),
  };
  if (!sameMember || previousBinding !== identity.expectedEmailHash) {
    cancelPendingSync(home);
    for (const file of ['sync-schedule.json', 'account-ledger.json', 'synced-hashes.json', 'last-payload.json', 'last-result.json', 'last-reminder.json']) {
      rmSync(join(dir, file), { force: true });
    }
  }
  writeJsonAtomic(cfgPath, next, 0o600);
  return next;
}

export function assertCurrentClient(cfg, home) {
  const current = readJsonSafe(join(clientConfigDir(home), 'client.json'));
  if (!current || current.url !== cfg.url || current.token !== cfg.token || current.joinedAt !== cfg.joinedAt) {
    throw new Error('Family membership changed during sync.');
  }
}

export async function pushClientSync({ cfg, payload, nextSyncedHashes, home, fetchFn, assertCurrent }) {
  const path = join(clientConfigDir(home), 'synced-hashes.json');
  const confirmed = { ...nextSyncedHashes };
  // Unchanged buckets were already acknowledged. Outgoing buckets remain pending
  // until the server confirms them, including during a forced full sync.
  for (const bucket of payload.buckets) delete confirmed[bucketKey(bucket)];
  const result = await pushSyncPayload({
    url: cfg.url, token: cfg.token, payload, fetchFn, assertCurrent,
    onBatchAccepted(batch) {
      for (const bucket of batch) {
        const key = bucketKey(bucket);
        confirmed[key] = nextSyncedHashes[key];
      }
      writeJsonAtomic(path, confirmed, 0o600);
    },
  });
  return {
    ...result,
    usageSyncComplete: Boolean(payload.usageThroughAt && !result.pausedByAccountMismatch && !result.integrityBlocked &&
      result.acceptedBuckets === payload.buckets.length &&
      (result.usageThroughAt === undefined || result.usageThroughAt !== null)),
  };
}
