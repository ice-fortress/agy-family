// IDE-only member sync. Runs inside the Antigravity / VS Code extension process:
// reads ~/.gemini/jetski-standalone-oauth-token, fetches Cloud Code quota, scans local
// usage buckets, and POSTs /api/sync. Does not spawn the agy-family CLI, a daemon, or statusLine.

import { homedir } from 'node:os';
import {
  buildSyncPayload,
  noteAutoSyncCompleted,
  pushSyncPayload,
  rememberServerSyncInterval,
} from '../../core/src/index.mjs';

export async function syncMemberFromExtension({
  home = homedir(),
  deviceId,
  clientVersion = '0.6.13',
  reader = null,
  fileCache = null,
  syncedHashes = null,
  expectedEmailHash = '',
  ideStateDbPath = '',
  sqlJsModule = null,
  accountLedger = null,
  fullSync = false,
  lookbackDays = 31,
  url,
  token,
  fetchFn,
  personalQuotaFetch = null,
  now = Date.now(),
} = {}) {
  if (!url || !token) {
    const err = new Error(
      'Not joined yet. Paste the agyfam:// invite once in the IDE. The agy-family CLI is not required to upload quota.',
    );
    err.code = 'not-joined';
    throw err;
  }

  const built = await buildSyncPayload({
    deviceId,
    clientKind: 'extension',
    clientVersion,
    home,
    reader,
    fileCache,
    syncedHashes,
    expectedEmailHash,
    ideStateDbPath,
    sqlJsModule,
    accountLedger,
    fullSync,
    lookbackDays,
    now,
    refreshPersonalQuota: true,
    forcePersonalQuota: true,
    personalQuotaFetch,
  });

  const res = await pushSyncPayload({
    url,
    token,
    payload: built.payload,
    ...(fetchFn ? { fetchFn } : {}),
  });
  const intervalSeconds = rememberServerSyncInterval({
    home,
    intervalSeconds: res?.syncIntervalSeconds,
    now,
  });
  noteAutoSyncCompleted({ home, now });
  return { ...built, res, intervalSeconds };
}
