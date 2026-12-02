import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { hashEmailSha256 } from '../packages/core/src/index.mjs';
import { claimAutoSyncSlot, msUntilNextAutoSync, resolveSyncIntervalSeconds } from '../packages/core/src/sync-interval.mjs';
import { createNodeSqliteReader } from '../packages/core/src/scanner.mjs';
import { CLOUD_CODE_DAILY_BASE } from '../packages/core/src/cloud-quota.mjs';
import { syncMemberFromExtension } from '../packages/extension/src/member-sync.mjs';

function encodeVarint(value) {
  let v = BigInt(value);
  const bytes = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (v > 0n);
  return Buffer.from(bytes);
}

function encodeFieldVarint(fieldNum, value) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 0), encodeVarint(value)]);
}

function encodeFieldBytes(fieldNum, buf) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(buf.length), buf]);
}

function makeStepMetadata({ tsMs, modelEnum = 1535, input = 50_000, output = 4_000, cacheRead = 0 }) {
  const sec = Math.floor(tsMs / 1000);
  const nanos = (tsMs % 1000) * 1_000_000;
  const tsMsg = Buffer.concat([encodeFieldVarint(1, sec), encodeFieldVarint(2, nanos)]);
  const usageMsg = Buffer.concat([
    encodeFieldVarint(1, modelEnum),
    encodeFieldVarint(2, input),
    encodeFieldVarint(3, output),
    encodeFieldVarint(5, cacheRead),
  ]);
  return Buffer.concat([encodeFieldBytes(8, tsMsg), encodeFieldBytes(9, usageMsg)]);
}

function cloudFetch(calls, accessToken) {
  return async (url, opts) => {
    calls.push({ url: String(url), method: opts?.method, body: opts?.body, headers: opts?.headers });
    if (String(url).endsWith('v1internal:loadCodeAssist')) {
      return new Response(
        JSON.stringify({
          cloudaicompanionProject: 'proj-ide',
          paidTier: { id: 'GOOGLE_ONE_ULTRA' },
          currentTier: { id: 'FREE', usesGcpTos: false },
        }),
        { status: 200 },
      );
    }
    if (String(url).endsWith('v1internal:fetchAvailableModels')) {
      return new Response(JSON.stringify({ models: {} }), { status: 200 });
    }
    if (String(url).endsWith('v1internal:retrieveUserQuotaSummary')) {
      return new Response(
        JSON.stringify({
          groups: [
            {
              buckets: [
                { bucketId: 'gemini-5h', remainingFraction: 0.42, resetTime: '2026-12-02T13:00:00Z' },
                { bucketId: 'gemini-weekly', remainingFraction: 0.77, resetTime: '2026-12-08T00:00:00Z' },
                { bucketId: 'claude:5h', remainingFraction: 0.15, resetTime: '2026-12-02T13:00:00Z' },
                { bucketId: '3p-weekly', remainingFraction: 0.9, resetTime: '2026-12-08T00:00:00Z' },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }
    throw new Error(`unexpected cloud call ${url}`);
  };
}

test('the IDE extension uploads Cloud Code quota and usage buckets without the CLI', async () => {
  const extensionSource = readFileSync(new URL('../packages/extension/src/extension.mjs', import.meta.url), 'utf8');
  const memberSource = readFileSync(new URL('../packages/extension/src/member-sync.mjs', import.meta.url), 'utf8');
  assert.match(extensionSource, /syncMemberFromExtension/);
  assert.equal(extensionSource.includes('probeLiveQuotaViaAgyCli'), false);
  assert.equal(memberSource.includes('probeLiveQuotaViaAgyCli'), false);
  assert.equal(memberSource.includes('statusline'), false);
  assert.equal(memberSource.includes('child_process'), false);

  const home = join(tmpdir(), `agy-family-ext-sync-${Date.now()}`);
  const email = 'member.one@gmail.com';
  const emailHash = hashEmailSha256(email);
  const accessToken = 'ya29.extension-access-token';
  const now = Date.UTC(2026, 11, 2, 8, 0, 0);
  mkdirSync(join(home, '.gemini', 'antigravity', 'conversations'), { recursive: true });
  writeFileSync(
    join(home, '.gemini', 'jetski-standalone-oauth-token'),
    JSON.stringify({
      id_token_email: email,
      token: {
        access_token: accessToken,
        refresh_token: '1//unused-refresh',
        expiry: new Date(now + 3_600_000).toISOString(),
      },
    }),
    'utf8',
  );
  const db = new DatabaseSync(join(home, '.gemini', 'antigravity', 'conversations', 'conv.db'));
  db.exec('CREATE TABLE steps (step_type INTEGER, status INTEGER, metadata BLOB)');
  db.prepare('INSERT INTO steps (step_type, status, metadata) VALUES (?, ?, ?)').run(
    15,
    3,
    makeStepMetadata({ tsMs: now - 60_000, input: 1200, output: 30 }),
  );
  db.close();

  const reader = await createNodeSqliteReader();
  const cloudCalls = [];
  const posted = [];
  try {
    await assert.rejects(
      () => syncMemberFromExtension({ home, deviceId: 'ext-device', now, reader }),
      (err) => err.code === 'not-joined' && !/install/i.test(err.message),
    );

    const first = await syncMemberFromExtension({
      home,
      deviceId: 'ext-device',
      clientVersion: '0.6.13',
      reader,
      expectedEmailHash: emailHash,
      url: 'https://board.example',
      token: 'member-token',
      now,
      personalQuotaFetch: cloudFetch(cloudCalls, accessToken),
      fetchFn: async (url, opts) => {
        posted.push({ url: String(url), body: JSON.parse(opts.body), authorization: opts.headers.Authorization });
        return new Response(
          JSON.stringify({ ok: true, acceptedBuckets: 1, syncIntervalSeconds: 5, member: { id: 'm1', name: 'Member' } }),
          { status: 200 },
        );
      },
    });

    assert.equal(first.payload.client.kind, 'extension');
    assert.equal(first.payload.buckets.length, 1);
    assert.equal(first.payload.buckets[0].inputTokens, 1200);
    assert.equal(first.payload.subscriptionQuota.source, 'cloud-code');
    assert.equal(first.payload.subscriptionQuota.buckets['gemini-5h'].remainingFraction, 0.42);
    assert.equal(first.payload.subscriptionQuota.buckets['3p-5h'].remainingFraction, 0.15);
    assert.equal(JSON.stringify(first.payload).includes(accessToken), false);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].url, 'https://board.example/api/sync');
    assert.equal(posted[0].authorization, 'Bearer member-token');
    assert.equal(posted[0].body.subscriptionQuota.source, 'cloud-code');
    assert.equal(posted[0].body.buckets.length, 1);
    const load = cloudCalls.find((call) => call.url.endsWith('v1internal:loadCodeAssist'));
    assert.equal(load.url, `${CLOUD_CODE_DAILY_BASE}/v1internal:loadCodeAssist`);
    assert.equal(load.headers.Authorization, `Bearer ${accessToken}`);
    assert.equal(existsSync(join(home, '.gemini', 'antigravity-cli', 'settings.json')), false);
    assert.equal(existsSync(join(home, '.config', 'agy-family', 'master.json')), false);
    assert.equal(resolveSyncIntervalSeconds({ home }), 5);
    assert.equal(msUntilNextAutoSync({ home, now }), 5_000);
    const early = claimAutoSyncSlot({ home, now: now + 1_000 });
    assert.equal(early.claimed, false);

    cloudCalls.length = 0;
    const second = await syncMemberFromExtension({
      home,
      deviceId: 'ext-device',
      reader,
      expectedEmailHash: emailHash,
      url: 'https://board.example',
      token: 'member-token',
      now: now + 5_000,
      personalQuotaFetch: cloudFetch(cloudCalls, accessToken),
      fetchFn: async () => new Response(JSON.stringify({ ok: true, syncIntervalSeconds: 5 }), { status: 200 }),
    });
    assert.equal(second.payload.subscriptionQuota.source, 'cloud-code');
    assert.equal(cloudCalls.some((call) => call.url.endsWith('v1internal:loadCodeAssist')), true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
