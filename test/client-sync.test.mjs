import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { fetchBoardSummary, pushSyncPayload, requestWebLoginTicket, fetchMemberIdentity, pushMasterQuotaToServer,
  hashEmailSha256, diffSyncBuckets, encodeInviteUri, HOUR_MS } from '../packages/core/src/index.mjs';
import { adminApiRequest, savedBoardCredentials, upsertHostEntry } from '../packages/cli/src/host.mjs';
import { clientConfigDir, joinFamilyBoard, pushClientSync } from '../packages/cli/src/client-state.mjs';
import { startNodeServer } from '../packages/server-node/src/server.mjs';
import { makeStepMetadata } from './fixtures/usage.mjs';

const runNode = promisify(execFile);
const cli = fileURLToPath(new URL('../packages/cli/bin/agy-family.mjs', import.meta.url));
const preload = fileURLToPath(new URL('./fixtures/isolated-cli.mjs', import.meta.url));
function profile(t) {
  const home = mkdtempSync(join(tmpdir(), 'agf-client-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(clientConfigDir(home), { recursive: true });
  return home;
}
function runCli(home, origin, args, input = '') {
  const run = runNode(process.execPath, ['--import', preload, cli, ...args], {
    env: { ...process.env, AGY_TEST_PROFILE: home, AGY_TEST_BOARD_ORIGIN: origin, AGY_FAMILY_ADMIN_KEY: 'ambient-test' },
  });
  run.child.stdin.end(input);
  return run;
}

// This local server records only fixture requests. All boards share an origin but
// have different base paths, including one that differs only in path case.
test('CLI credentials follow the complete selected board URL and explicit keys work', async (t) => {
  const home = profile(t);
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ path: req.url, headers: req.headers });
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        ok: true,
        summary: {},
        members: [],
        scope: 'member',
        ticket: 'agt_0123456789abcdef0123456789abcdef',
      }),
    );
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  t.after(() => new Promise((done) => server.close(done)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const a = `${origin}/team`, b = `${origin}/Team`, other = `${origin}/other`;
  const hosts = { active: 'a', hosts: [{ id: 'a', url: `${a}/`, adminKey: 'a-key' }, { id: 'b', url: b, adminKey: 'b-key' }] };
  writeFileSync(join(clientConfigDir(home), 'hosts.json'), JSON.stringify(hosts));
  writeFileSync(join(clientConfigDir(home), 'client.json'), JSON.stringify({ url: `${a}/`, token: 'member-a', viewKey: 'view-a' }));
  for (const args of [['invite', 'New'], ['open', '--link'], ['open', '--joined', '--link'], ['master', 'set'], ['status']]) {
    await assert.rejects(runCli(home, origin, [...args, '--url', other]));
  }
  assert.equal(requests.length, 0);
  await runCli(home, origin, ['status', '--group', 'b']);
  await runCli(home, origin, ['open', '--link', '--url', `${b}/`]);
  await runCli(home, origin, ['master', 'set', '--url', b, '--gemini-5h', '50']);
  for (const r of requests) {
    assert.ok(r.path.startsWith('/Team/'));
    assert.equal(r.headers['x-admin-key'], 'b-key');
    assert.equal(r.headers.authorization, undefined);
    assert.equal(r.headers['x-view-key'], undefined);
    assert.equal(r.path.includes('view-a'), false);
  }
  await runCli(home, origin, ['status', '--url', a]);
  assert.equal(requests.at(-1).headers.authorization, 'Bearer member-a');
  assert.equal(requests.at(-1).headers['x-view-key'], 'view-a');
  await runCli(home, origin, ['invite', 'New', '--url', other, '--admin-key', 'explicit', '--json']);
  assert.equal(requests.at(-1).headers['x-admin-key'], 'explicit');
  await runCli(home, origin, ['status', '--url', other, '--view-key', 'view-other']);
  assert.equal(requests.at(-1).headers['x-view-key'], 'view-other');
  assert.equal(requests.at(-1).headers.authorization, undefined);
  upsertHostEntry({ id: 'b', url: other }, { home });
  assert.equal(savedBoardCredentials(other, { home }).adminKey, '');
});

test('board API clients disallow redirects on every authenticated request', async () => {
  let calls = 0;
  const fetchFn = async (_url, options) => {
    calls++;
    assert.equal(options.redirect, 'error');
    return Response.json({
      authenticated: true,
      memberId: 'member',
      expectedEmailHash: null,
      ok: true,
      acceptedBuckets: 0,
      ticket: 'agt_0123456789abcdef0123456789abcdef',
    });
  };
  const opts = { url: 'https://board.test/group', token: 'fixture-member', adminKey: 'fixture-admin', fetchFn };
  await adminApiRequest({ ...opts, path: '/api/admin/overview' });
  await pushMasterQuotaToServer({ ...opts, quota: {} });
  await fetchBoardSummary(opts);
  await requestWebLoginTicket(opts);
  await fetchMemberIdentity(opts);
  await pushSyncPayload({ ...opts, payload: { buckets: [] } });
  assert.equal(calls, 6);
});

test('both join commands preserve private offsets across token rotations and reset them for another member', async (t) => {
  const home = profile(t);
  const server = await startNodeServer({ dbPath: ':memory:', port: 0, host: '127.0.0.1', adminKey: 'test' });
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.port}`;
  const admin = (path, body) => adminApiRequest({ url: origin, adminKey: 'test', path: `/api/admin/members${path}`, method: 'POST', body });
  const email = 'family@example.test';
  const first = await admin('', { name: 'Alice', email });
  const dir = join(home, '.gemini', 'antigravity-cli', 'conversations');
  mkdirSync(dir, { recursive: true });
  const active = (addr) => writeFileSync(join(home, '.gemini', 'jetski-standalone-oauth-token'), JSON.stringify({ id_token_email: addr }));
  const tsMs = Date.now() - 60_000;
  const db = new DatabaseSync(join(dir, 'usage.db'));
  t.after(() => db.close());
  db.exec('CREATE TABLE steps (step_type INTEGER, status INTEGER, metadata BLOB)');
  const add = (input) => db.prepare('INSERT INTO steps VALUES (15, 3, ?)').run(makeStepMetadata({ tsMs, input }));
  const total = async (id) => (await server.db.get('SELECT SUM(input_tokens) AS n FROM usage_buckets WHERE member_id = ?', [id])).n;
  const joinViaHook = async (invite) => {
    const input = JSON.stringify({ lastUserInput: `/family join ${invite}`, invocationNum: 0 });
    const { stdout } = await runCli(home, origin, ['hook-run', 'pre-invocation'], input);
    assert.match(JSON.parse(stdout).injectSteps[0].systemMessage.metadata.user_markdown, /已加入家庭组/);
  };
  active(email);
  add(100);
  await runCli(home, origin, ['join', first.inviteUri, '--no-hook']);
  assert.equal(await total(first.member.id), 100);
  active('private@example.test');
  add(200);
  await runCli(home, origin, ['sync', '--no-probe']);
  active(email);
  const rotate = () => admin(`/${first.member.id}/rotate`);
  // Both legacy formats omit the member ID and the bound account hash. A
  // different display name must not affect the persisted attribution ledger.
  const second = await rotate();
  await runCli(home, origin, ['join', origin, second.token, '--no-hook']);
  assert.equal(await total(first.member.id), 100);
  const third = await rotate();
  await joinViaHook(encodeInviteUri({ url: origin, token: third.token, memberName: 'Old name' }));
  assert.equal(await total(first.member.id), 100);
  await assert.rejects(runCli(home, origin, ['join', first.inviteUri, '--no-hook']));
  const cfg = JSON.parse(readFileSync(join(clientConfigDir(home), 'client.json')));
  assert.equal(cfg.token, third.token);
  assert.equal(cfg.expectedEmailHash, hashEmailSha256(email));
  assert.equal(cfg.memberId, first.member.id);
  const different = await admin('', { name: 'Alice', email });
  await joinViaHook(different.inviteUri);
  assert.equal(await total(different.member.id), 300);
  assert.equal(await total(first.member.id), 100);
});

test('legacy board verifies binding with a metadata-only heartbeat before the join scan', async () => {
  const calls = [];
  const expectedEmailHash = hashEmailSha256('family@example.test');
  const identity = await fetchMemberIdentity({ url: 'https://board.test', token: 'fixture', deviceId: 'device', fetchFn: async (url, opts) => {
    calls.push(new URL(url).pathname);
    if (url.endsWith('/me')) return Response.json({ authenticated: true, memberId: 'm', memberName: 'M' });
    assert.deepEqual(JSON.parse(opts.body), { deviceId: 'device', buckets: [] });
    return Response.json({ ok: true, acceptedBuckets: 0, member: { id: 'm', expectedEmailHash } });
  } });
  assert.deepEqual(calls, ['/api/auth/me', '/api/sync']);
  assert.equal(identity.expectedEmailHash, expectedEmailHash);
});

test('batch checkpoints survive a partial sync and retry only outstanding buckets, including snapshot metadata once', async (t) => {
  const home = profile(t);
  const cfg = { url: 'https://board.test', token: 'test' };
  const buckets = Array.from({ length: 1004 }, (_, i) => ({ hourMs: i * HOUR_MS, source: 'cli', model: 'Test', inputTokens: i, steps: 1 }));
  const diff = diffSyncBuckets(buckets);
  const payload = { syncMode: 'full', buckets, client: { kind: 'cli' }, deviceId: 'device', account: { status: 'unbound' },
    odometer: { allTimeSteps: 1004 }, subscriptionQuota: { observedAt: 1 } };
  const sent = [];
  const fetchFn = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    sent.push(body);
    if (sent.length === 2) return Response.json({ error: 'fixture interruption' }, { status: 503 });
    return Response.json({ ok: true, acceptedBuckets: body.buckets.length, integrityBlocked: 1,
      member: { id: 'm', count: sent.length }, masterQuotaUpdated: Boolean(body.subscriptionQuota) });
  };
  const checkpoint = () => JSON.parse(readFileSync(join(clientConfigDir(home), 'synced-hashes.json')));
  await assert.rejects(pushClientSync({ cfg, home, payload, nextSyncedHashes: diff.nextSyncedHashes, fetchFn }), /interruption/);
  assert.deepEqual(sent.map((b) => b.buckets.length), [1000, 4]);
  assert.deepEqual(checkpoint(), diffSyncBuckets(buckets.slice(0, 1000)).nextSyncedHashes);
  assert.equal(sent[0].odometer, undefined);
  assert.equal(sent[0].subscriptionQuota, undefined);
  const pending = diffSyncBuckets(buckets, checkpoint());
  await pushClientSync({ cfg, home, payload: { ...payload, buckets: pending.buckets, syncMode: 'delta' }, nextSyncedHashes: pending.nextSyncedHashes, fetchFn });
  assert.equal(sent[2].buckets.length, 4);
  assert.deepEqual(sent[2].odometer, payload.odometer);
  assert.deepEqual(sent[2].subscriptionQuota, payload.subscriptionQuota);
  assert.deepEqual(checkpoint(), diff.nextSyncedHashes);
  const result = await pushSyncPayload({ ...cfg, payload, fetchFn });
  assert.equal(result.acceptedBuckets, 1004);
  assert.equal(result.integrityBlocked, 2);
  assert.equal(result.masterQuotaUpdated, true);
  assert.equal(result.member.count, sent.length);
  assert.ok(sent.every((body) => body.deviceId === 'device' && body.client.kind === 'cli' && body.account.status === 'unbound'));
  const partial = (reply) => pushClientSync({
    cfg, home, payload: { ...payload, buckets: buckets.slice(0, 2) },
    nextSyncedHashes: diffSyncBuckets(buckets.slice(0, 2)).nextSyncedHashes,
    fetchFn: async () => Response.json({ ok: true, ...reply }),
  });
  assert.equal((await partial({ acceptedBuckets: 0, pausedByAccountMismatch: true })).pausedByAccountMismatch, true);
  assert.deepEqual(checkpoint(), diff.nextSyncedHashes);
  await assert.rejects(partial({ acceptedBuckets: 3 }), /acknowledgement/);
  assert.deepEqual(checkpoint(), diff.nextSyncedHashes);
  await partial({ acceptedBuckets: 1 }); // Legacy response identifies no individual bucket.
  assert.deepEqual(checkpoint(), {});
  await partial({ acceptedBuckets: 1, acceptedBucketIndexes: [1] });
  assert.deepEqual(checkpoint(), diffSyncBuckets([buckets[1]]).nextSyncedHashes);
});

test('a 1004-bucket first sync reaches the SQLite board and remains idempotent', async (t) => {
  const server = await startNodeServer({ dbPath: ':memory:', port: 0, host: '127.0.0.1', adminKey: 'fixture' });
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.port}`;
  const { token } = await adminApiRequest({ url, adminKey: 'fixture', path: '/api/admin/members', method: 'POST', body: { name: 'Manager', role: 'manager' } });
  const now = Date.now();
  const endHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  const buckets = Array.from({ length: 1004 }, (_, i) => ({
    hourMs: endHour - (250 - Math.floor(i / 4)) * HOUR_MS,
    source: i % 4 < 2 ? 'cli' : 'desktop', model: i % 2 ? 'Claude Sonnet 4.6' : 'Gemini 4 Neon', inputTokens: 100, steps: 1,
  }));
  const opts = { url, token, payload: { deviceId: 'device', buckets, odometer: { allTimeSteps: 1004 },
    subscriptionQuota: { observedAt: now, planTier: 'Google AI Pro', buckets: { 'gemini-weekly': { remainingFraction: 0.8 } } } } };
  for (let pass = 0; pass < 2; pass++) {
    const result = await pushSyncPayload(opts);
    assert.equal(result.acceptedBuckets, 1004);
    assert.equal(result.integrityBlocked, 0);
    assert.equal(result.masterSubscriptionQuota.gemini.weeklyPct, 80);
    assert.equal((await server.db.get('SELECT SUM(steps) AS steps FROM usage_buckets')).steps, 1004);
  }
  let confirmed;
  const mixed = await pushSyncPayload({ url, token, payload: { deviceId: 'device', buckets: [null, buckets[0]] },
    onBatchAccepted: (batch) => { confirmed = batch; } });
  assert.equal(mixed.acceptedBuckets, 1);
  assert.deepEqual(confirmed, [buckets[0]]);
  const heartbeat = await pushSyncPayload({ ...opts, payload: { deviceId: 'device', buckets: [] } });
  assert.equal(heartbeat.acceptedBuckets, 0);
  assert.equal(heartbeat.member.name, 'Manager');
});

test('a different board or changed family account starts a fresh attribution ledger', async (t) => {
  const home = profile(t);
  const dir = clientConfigDir(home);
  const ledger = join(dir, 'account-ledger.json');
  const family = hashEmailSha256('family@example.test');
  let expectedEmailHash = family;
  const joinAt = (board) => joinFamilyBoard(encodeInviteUri({ url: board, token: 'fixture' }), { home,
    fetchFn: async () => Response.json({ authenticated: true, memberId: 'm1', memberName: 'Member', expectedEmailHash }) });
  const first = 'https://board.test/team', second = 'https://board.test/Team';
  await joinAt(first);
  writeFileSync(ledger, JSON.stringify({ expectedEmailHash: family, initialized: true }));
  await joinAt(`${first}/`);
  assert.equal(existsSync(ledger), true);
  await joinAt(second);
  assert.equal(existsSync(ledger), false);
  writeFileSync(ledger, JSON.stringify({ expectedEmailHash: family, initialized: true }));
  expectedEmailHash = hashEmailSha256('changed@example.test');
  await joinAt(second);
  assert.equal(existsSync(ledger), false);
});
