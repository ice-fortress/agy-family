// Local copy of the board's sync interval.
// The family manager sets one interval. The Stop hook (and `sync --watch`) read this
// file to throttle auto-sync. A local CLI flag never overrides the board interval.
// Until a sync response has been saved (offline, or not synced yet), the interval is 180s.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  clampSyncIntervalSeconds,
  DEFAULT_SYNC_INTERVAL_SECONDS,
} from './sync-interval-policy.mjs';

export {
  clampSyncIntervalSeconds,
  DEFAULT_SYNC_INTERVAL_SECONDS,
  MAX_SYNC_INTERVAL_SECONDS,
  MIN_SYNC_INTERVAL_SECONDS,
} from './sync-interval-policy.mjs';

export function syncSchedulePath(home = homedir()) {
  return join(home, '.config', 'agy-family', 'sync-schedule.json');
}

function writeJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data)}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    // Ignore chmod errors on non-POSIX systems.
  }
  renameSync(tmp, filePath);
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Ignore chmod errors on non-POSIX systems.
  }
}

function readSchedule(home) {
  const filePath = syncSchedulePath(home);
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSchedule(home, data) {
  writeJsonAtomic(syncSchedulePath(home), data);
}

export function resolveSyncIntervalSeconds({ home = homedir() } = {}) {
  const data = readSchedule(home);
  if (data.intervalSource === 'server') return clampSyncIntervalSeconds(data.intervalSeconds);
  return DEFAULT_SYNC_INTERVAL_SECONDS;
}

export function rememberServerSyncInterval({
  home = homedir(),
  intervalSeconds,
  now = Date.now(),
} = {}) {
  if (intervalSeconds === undefined || intervalSeconds === null || intervalSeconds === '') return null;
  const sec = clampSyncIntervalSeconds(intervalSeconds);
  const prev = readSchedule(home);
  writeSchedule(home, {
    ...prev,
    intervalSeconds: sec,
    intervalSource: 'server',
    intervalUpdatedAt: now,
  });
  return sec;
}

function lastActivity(data) {
  return Math.max(Number(data.lastAttemptAt) || 0, Number(data.lastCompletedAt) || 0, Number(data.lastAutoSyncAt) || 0);
}

export function claimAutoSyncSlot({
  home = homedir(),
  now = Date.now(),
  alreadyClaimed = false,
} = {}) {
  const intervalSeconds = resolveSyncIntervalSeconds({ home });
  const prev = readSchedule(home);
  const last = lastActivity(prev);
  const intervalMs = intervalSeconds * 1000;
  if (!alreadyClaimed && last > 0 && now - last < intervalMs) {
    return { claimed: false, intervalSeconds, lastAutoSyncAt: last };
  }
  writeSchedule(home, { ...prev, lastAttemptAt: now });
  return { claimed: true, intervalSeconds, lastAutoSyncAt: now };
}

export function noteAutoSyncCompleted({ home = homedir(), now = Date.now() } = {}) {
  const prev = readSchedule(home);
  writeSchedule(home, { ...prev, lastCompletedAt: now });
  return resolveSyncIntervalSeconds({ home });
}

export function msUntilNextAutoSync({ home = homedir(), now = Date.now() } = {}) {
  const intervalMs = resolveSyncIntervalSeconds({ home }) * 1000;
  const last = lastActivity(readSchedule(home));
  if (!last) return intervalMs;
  return Math.max(0, intervalMs - (now - last));
}
