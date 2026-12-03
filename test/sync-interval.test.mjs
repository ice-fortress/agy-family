import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../packages/server-core/src/index.mjs';
import { createSqliteAdapter } from '../packages/server-node/src/db-sqlite.mjs';
import {
  claimAutoSyncSlot,
  clampSyncIntervalSeconds,
  DEFAULT_SYNC_INTERVAL_SECONDS,
  msUntilNextAutoSync,
  rememberServerSyncInterval,
  resolveSyncIntervalSeconds,
} from '../packages/core/src/index.mjs';

test('sync interval clamps to 15–3600 and ignores a local schedule until the board has been saved', () => {
  assert.equal(DEFAULT_SYNC_INTERVAL_SECONDS, 180);
  assert.equal(clampSyncIntervalSeconds(undefined), 180);
  assert.equal(clampSyncIntervalSeconds(0), 180);
  assert.equal(clampSyncIntervalSeconds(3), 15);
  assert.equal(clampSyncIntervalSeconds(5), 15);
  assert.equal(clampSyncIntervalSeconds(15), 15);
  assert.equal(clampSyncIntervalSeconds(45), 45);
  assert.equal(clampSyncIntervalSeconds(180.4), 180);
  assert.equal(clampSyncIntervalSeconds(9999), 3600);

  const home = mkdtempSync(join(tmpdir(), 'agf-interval-'));
  try {
    assert.equal(resolveSyncIntervalSeconds({ home }), 180);
    assert.equal(msUntilNextAutoSync({ home, now: 1_000 }), 180_000);

    const dir = join(home, '.config', 'agy-family');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'sync-schedule.json'),
      JSON.stringify({ intervalSeconds: 60, intervalSource: 'vscode' }),
    );
    assert.equal(resolveSyncIntervalSeconds({ home }), 180);

    assert.equal(rememberServerSyncInterval({ home, intervalSeconds: 90, now: 5_000 }), 90);
    assert.equal(resolveSyncIntervalSeconds({ home }), 90);

    const first = claimAutoSyncSlot({ home, now: 10_000 });
    assert.equal(first.claimed, true);
    assert.equal(first.intervalSeconds, 90);
    const early = claimAutoSyncSlot({ home, now: 50_000 });
    assert.equal(early.claimed, false);
    const held = claimAutoSyncSlot({ home, now: 50_000, alreadyClaimed: true });
    assert.equal(held.claimed, true);
    const next = claimAutoSyncSlot({ home, now: 50_000 + 90_000 });
    assert.equal(next.claimed, true);
    assert.equal(msUntilNextAutoSync({ home, now: 50_000 + 90_000 }), 90_000);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('admin can set one sync interval and members receive it on POST /api/sync', async () => {
  const db = createSqliteAdapter(':memory:');
  const app = createApp({
    db,
    adminKey: 'admin-key',
    publicBaseUrl: 'https://pool.example.com',
    nowFn: () => Date.UTC(2026, 11, 2, 8, 0, 0),
  });
  const adminHeaders = { 'X-Admin-Key': 'admin-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://pool.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  const before = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.equal(before.settings.syncIntervalSeconds, 180);

  const low = await (
    await req('/api/admin/settings', {
      method: 'PATCH',
      headers: adminHeaders,
      body: { syncIntervalSeconds: 3 },
    })
  ).json();
  assert.equal(low.settings.syncIntervalSeconds, 15);

  // Legacy DB value below 15s (e.g. previously saved 5s) auto-clamps to 15s when read
  await db.run(
    "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('syncIntervalSeconds', '5', ?)",
    [Date.now()],
  );
  const legacyOverview = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.equal(legacyOverview.settings.syncIntervalSeconds, 15);

  const high = await (
    await req('/api/admin/settings', {
      method: 'PATCH',
      headers: adminHeaders,
      body: { syncIntervalSeconds: 99999 },
    })
  ).json();
  assert.equal(high.settings.syncIntervalSeconds, 3600);

  const saved = await (
    await req('/api/admin/settings', {
      method: 'PATCH',
      headers: adminHeaders,
      body: { syncIntervalSeconds: 240 },
    })
  ).json();
  assert.equal(saved.settings.syncIntervalSeconds, 240);

  const created = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Ada' },
    })
  ).json();
  const synced = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${created.token}` },
      body: {
        deviceId: 'dev_ada',
        client: { kind: 'cli', version: '0.6.12' },
        buckets: [],
      },
    })
  ).json();
  assert.equal(synced.ok, true);
  assert.equal(synced.syncIntervalSeconds, 240);
  assert.equal(synced.acceptedBuckets, 0);
});
