import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { createApp } from '../packages/server-core/src/index.mjs';
import { renderDashboardHtml } from '../packages/server-core/src/ui.mjs';
import { dispatchWebhook, validateWebhookUrl } from '../packages/server-core/src/webhooks.mjs';
import { createSqliteAdapter } from '../packages/server-node/src/db-sqlite.mjs';
import { startNodeServer } from '../packages/server-node/src/server.mjs';

test('end-to-end family board lifecycle: admin CRUD, idempotent multi-device sync, caps, webhooks, reconciliation, and privacy', async () => {
  const db = createSqliteAdapter(':memory:');
  const webhooksSent = [];
  const mockFetch = async (url, opts) => {
    webhooksSent.push({ url, body: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const now = Date.UTC(2026, 10, 29, 10, 30, 0);
  const app = createApp({
    db,
    adminKey: 'super-secret-admin-key',
    publicBaseUrl: 'https://pool.example.com',
    fetchFn: mockFetch,
    nowFn: () => now,
  });

  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://pool.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  // 1. Admin auth rejects unauthorized requests
  assert.equal((await req('/api/admin/overview')).status, 401);
  assert.equal((await req('/api/admin/overview', { headers: { 'X-Admin-Key': 'wrong' } })).status, 401);

  const adminHeaders = { 'X-Admin-Key': 'super-secret-admin-key' };

  // 2. Configure webhook and default caps
  const setRes = await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: {
      boardTitle: '测试拼车家庭组',
      defaultDailyCapUsd: 10,
      defaultWeeklyCapUsd: 50,
      warnPct: 80,
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/test-123',
    },
  });
  assert.equal(setRes.status, 200);

  // 3. Create two members: Alice (custom $5 daily cap) and Bob (default $10 daily cap)
  const aliceCreate = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Alice', color: '#38bdf8', dailyCapUsd: 5 },
    })
  ).json();
  assert.ok(aliceCreate.token.startsWith('agf_'));
  assert.ok(aliceCreate.inviteUri.startsWith('agyfam://join?d='));

  const bobCreate = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Bob', color: '#a78bfa' },
    })
  ).json();

  // 4. Alice syncs from Device A (with spoofed low estUsd=0.001 -> server MUST recompute trusted estUsd!)
  // Gemini 4 Neon: 1M input ($3) + 100k output ($1.5) = $4.50 -> 90% of $5 daily cap -> WARN!
  const syncBodyA = {
    deviceId: 'dev_work_mac_01',
    client: { kind: 'extension', version: '0.1.0' },
    buckets: [
      {
        hourMs: Date.UTC(2026, 10, 29, 9, 0, 0),
        source: 'desktop',
        model: 'Gemini 4 Neon',
        inputTokens: 1_000_000,
        outputTokens: 100_000,
        cacheReadTokens: 0,
        steps: 12,
        estUsd: 0.001,
      },
    ],
  };

  const sync1 = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceCreate.token}` },
      body: syncBodyA,
    })
  ).json();
  assert.equal(sync1.ok, true);
  assert.equal(sync1.member.dailyUsedUsd, 4.5);
  assert.equal(sync1.member.dailyStatus, 'warn');
  assert.equal(webhooksSent.length, 1);
  assert.equal(webhooksSent[0].body.msg_type, 'text');
  assert.ok(webhooksSent[0].body.content.text.includes('Alice'));

  // 5. Re-syncing identical payload from Device A is idempotent (no double-count, no duplicate webhook!)
  const sync1Repeat = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceCreate.token}` },
      body: syncBodyA,
    })
  ).json();
  assert.equal(sync1Repeat.member.dailyUsedUsd, 4.5);
  assert.equal(webhooksSent.length, 1);

  // 6. Alice also syncs from Device B (home CLI) adding $1.50 -> total $6.00 > $5.00 -> OVER + fires over-cap alert!
  const sync2 = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceCreate.token}` },
      body: {
        deviceId: 'dev_home_cli_02',
        client: { kind: 'cli', version: '0.1.0' },
        buckets: [
          {
            hourMs: Date.UTC(2026, 10, 29, 10, 0, 0),
            source: 'cli',
            model: 'Gemini 4 Neon',
            inputTokens: 500_000,
            outputTokens: 0,
            cacheReadTokens: 0,
            steps: 3,
          },
        ],
      },
    })
  ).json();
  assert.equal(sync2.member.dailyUsedUsd, 6);
  assert.equal(sync2.member.dailyStatus, 'over');
  assert.equal(webhooksSent.length, 2);

  // 7. Public board returns fair-use stats and NEVER leaks token hashes or device IDs
  const board = await (await req('/api/board?period=today')).json();
  assert.equal(board.boardTitle, '测试拼车家庭组');
  assert.equal(board.summary.totalUsd, 6);
  assert.equal(board.summary.overCapCount, 1);
  const aliceRow = board.members.find((m) => m.name === 'Alice');
  assert.equal(aliceRow.deviceCount, 2);
  assert.equal(aliceRow.sources.desktopUsd, 4.5);
  assert.equal(aliceRow.sources.cliUsd, 1.5);
  assert.equal(JSON.stringify(board).includes('dev_work_mac_01'), false);
  assert.equal(JSON.stringify(board).includes(aliceCreate.token), false);

  // 8. Token rotation immediately revokes old member token
  const rotated = await (
    await req(`/api/admin/members/${aliceCreate.member.id}/rotate`, { method: 'POST', headers: adminHeaders })
  ).json();
  assert.notEqual(rotated.token, aliceCreate.token);
  const oldTokRes = await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${aliceCreate.token}` },
    body: { deviceId: 'dev_work_mac_01', buckets: [] },
  });
  assert.equal(oldTokRes.status, 401);

  // 9. Shared AI Credits reconciliation detects unattributed drop (Bob never synced -> listed as offline!)
  // Record snapshot 1 in the past (2 days ago) directly, then snapshot 2 now with 2000 credits dropped
  const twoDaysAgo = now - 48 * 3_600_000;
  await db.run('INSERT INTO credit_snapshots (id, balance, note, recorded_at) VALUES (?, ?, ?, ?)', [
    'crd_prev',
    10000,
    'baseline',
    twoDaysAgo,
  ]);
  const credRes = await (
    await req('/api/admin/credits', {
      method: 'POST',
      headers: adminHeaders,
      body: { balance: 6000, note: 'check' }, // -4000 credits = ~$40 expected vs $6 reported -> unattributed!
    })
  ).json();
  assert.equal(credRes.reconciliation.deltaCredits, 4000);
  assert.equal(credRes.reconciliation.unattributedWarning, true);
  assert.ok(credRes.reconciliation.offlineDuringWindow.some((m) => m.name === 'Bob'));
  assert.equal(webhooksSent.length, 3);

  // 10. Optional boardViewKey protects /api/board, /api/board/member/:id, and /api/board/export.csv,
  // and newly generated/rotated invite URIs automatically embed the viewKey
  await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: { boardViewKey: 'carpool-2026' },
  });
  assert.equal((await req('/api/board')).status, 401);
  assert.equal((await req('/api/board?key=carpool-2026')).status, 200);
  assert.equal((await req(`/api/board/member/${aliceCreate.member.id}`)).status, 401);

  const detailRes = await req(`/api/board/member/${aliceCreate.member.id}?period=today&key=carpool-2026`);
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.name, 'Alice');
  assert.equal(detail.periodUsd, 6);
  assert.equal(detail.daily7d.length, 7);
  assert.ok(detail.daily7d.some((d) => Number(d.tokens) > 0), 'daily7d slots should include per-day token totals');
  assert.equal(detail.hourly.length, 24);
  assert.equal(detail.caps.capReason, 'daily');

  const csvRes = await req('/api/board/export.csv?period=today&key=carpool-2026');
  assert.equal(csvRes.status, 200);
  const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
  assert.deepEqual(Array.from(csvBytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
  const csvText = new TextDecoder('utf-8').decode(csvBytes);
  assert.ok(csvText.startsWith('Member,Online,'));
  assert.ok(csvText.includes('Alice'));

  // Member edit & pause/resume + rotated invite carries viewKey
  const patchRes = await req(`/api/admin/members/${bobCreate.member.id}`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: { name: 'Bob-Edited', weeklyCapUsd: 2, active: true },
  });
  assert.equal(patchRes.status, 200);

  // Weekly cap alert triggers cleanly when Bob exceeds his $2 weekly cap without exceeding $10 daily cap
  const bobSync = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobCreate.token}` },
      body: {
        deviceId: 'bob_dev_1',
        buckets: [
          {
            hourMs: Date.UTC(2026, 10, 29, 9, 0, 0),
            source: 'desktop',
            model: 'Model #9999', // Unknown enum -> conservative fallback rate ($2/1M input) -> $3.00
            inputTokens: 1_500_000,
            outputTokens: 0,
            cacheReadTokens: 0,
            steps: 5,
          },
        ],
      },
    })
  ).json();
  assert.equal(bobSync.member.weeklyUsedUsd, 3);
  assert.equal(bobSync.member.weeklyStatus, 'over');
  assert.equal(bobSync.member.capReason, 'weekly');
  assert.ok(webhooksSent.some((w) => w.body.content.text.includes('近 7 天约定上限')));

  // Delete mistyped credit snapshot
  const delCredRes = await req(`/api/admin/credits/${credRes.id}`, { method: 'DELETE', headers: adminHeaders });
  assert.equal(delCredRes.status, 200);

  // Rotated invite embeds boardViewKey
  const { decodeInviteInput } = await import('../packages/core/src/invite.mjs');
  const bobRotated = await (
    await req(`/api/admin/members/${bobCreate.member.id}/rotate`, { method: 'POST', headers: adminHeaders })
  ).json();
  assert.equal(decodeInviteInput(bobRotated.inviteUri).viewKey, 'carpool-2026');

  // 11. Public HTML dashboard serves cleanly without inline JSON.stringify onclick XSS/syntax bugs
  const html = await (await req('/')).text();
  assert.ok(html.includes('测试拼车家庭组'));
  assert.ok(html.includes('agy-family'));
  assert.equal(html.includes('onclick="navigator.clipboard.writeText('), false);
  assert.ok(html.includes('exportCsvBtn'));
  assert.ok(html.includes('guideBtn'));

  // 12. Malformed JSON returns 400
  const badJson = await app(
    new Request('https://pool.example.com/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobRotated.token}`, 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    }),
  );
  assert.equal(badJson.status, 400);

  db.close();
});

test('anti-tamper guardrails: high-water lock blocks rollbacks, odometer detects DB deletion, ghost-online reconciliation, and offline cron alerts', async () => {
  const db = createSqliteAdapter(':memory:');
  const webhooksSent = [];
  const mockFetch = async (url, opts) => {
    webhooksSent.push({ url, body: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  let now = Date.UTC(2026, 10, 29, 10, 0, 0);
  const app = createApp({
    db,
    adminKey: 'sec-key',
    publicBaseUrl: 'https://guard.example.com',
    fetchFn: mockFetch,
    nowFn: () => now,
  });

  const adminHeaders = { 'X-Admin-Key': 'sec-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://guard.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: {
      offlineAlertHours: 24,
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/audit',
    },
  });

  const alice = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Alice' } })).json();
  const ghost = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'GhostBob' } })).json();
  const offlineGuy = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'OfflineEve' } })).json();

  const hourMs = Date.UTC(2026, 10, 29, 9, 0, 0);

  // 1. Alice reports real usage ($4.50, 12 steps) + odometer
  const s1 = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}` },
      body: {
        deviceId: 'dev_alice_1',
        odometer: { dbFiles: 15, allTimeSteps: 100, allTimeTokens: 1_500_000 },
        buckets: [
          { hourMs, source: 'desktop', model: 'Gemini 4 Neon', inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 0, steps: 12 },
        ],
      },
    })
  ).json();
  assert.equal(s1.member.dailyUsedUsd, 4.5);
  assert.equal(s1.integrityBlocked, 0);

  // 2. Tamper attempt: Alice deletes local DBs & sends smaller bucket ($0.30, 1 step) + shrunken odometer
  const s2 = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}` },
      body: {
        deviceId: 'dev_alice_1',
        odometer: { dbFiles: 3, allTimeSteps: 10, allTimeTokens: 120_000 },
        buckets: [
          { hourMs, source: 'desktop', model: 'Gemini 4 Neon', inputTokens: 100_000, outputTokens: 0, cacheReadTokens: 0, steps: 1 },
        ],
      },
    })
  ).json();
  // Server MUST preserve high-water mark $4.50 and block the rollback!
  assert.equal(s2.member.dailyUsedUsd, 4.5);
  assert.equal(s2.integrityBlocked, 1);

  // Board surfaces integrity flag count without leaking device_id
  const board = await (await req('/api/board?period=today')).json();
  const aliceBoard = board.members.find((m) => m.name === 'Alice');
  assert.equal(aliceBoard.usedUsd, 4.5);
  assert.equal(aliceBoard.integrityFlags7d, 2); // bucket.rollback + odometer.shrink
  assert.equal(JSON.stringify(board).includes('dev_alice_1'), false);

  // Admin overview exposes both integrity events
  const overview = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.equal(overview.integrityEvents.length, 2);
  assert.ok(overview.integrityEvents.some((e) => e.kind === 'bucket.rollback'));
  assert.ok(overview.integrityEvents.some((e) => e.kind === 'odometer.shrink'));

  // 3. Ghost-online reconciliation: GhostBob sends an empty $0 heartbeat during the credits window while OfflineEve never syncs
  const prevSnapTs = now - 6 * 3_600_000;
  await db.run('INSERT INTO credit_snapshots (id, balance, note, recorded_at) VALUES (?, ?, ?, ?)', ['crd_base', 10_000, 'base', prevSnapTs]);
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${ghost.token}` },
    body: { deviceId: 'dev_ghost_1', buckets: [] },
  });
  const credDrop = await (
    await req('/api/admin/credits', {
      method: 'POST',
      headers: adminHeaders,
      body: { balance: 7_000, note: 'drop' }, // -3000 credits = ~$30 vs $4.50 reported
    })
  ).json();
  assert.equal(credDrop.reconciliation.unattributedWarning, true);
  assert.ok(credDrop.reconciliation.offlineDuringWindow.some((m) => m.name === 'OfflineEve'));
  assert.ok(credDrop.reconciliation.zeroReportedOnlineDuringWindow.some((m) => m.name === 'GhostBob'));

  // 4. Advance clock 30h -> OfflineEve (and everyone else not synced in 30h) flagged by check-offline, deduped on 2nd run
  now += 30 * 3_600_000;
  const off1 = await (await req('/api/admin/check-offline', { method: 'POST', headers: adminHeaders })).json();
  assert.equal(off1.offlineCount, 3);
  assert.equal(off1.alertedMembers.length, 3);
  const off2 = await (await req('/api/admin/check-offline', { method: 'POST', headers: adminHeaders })).json();
  assert.equal(off2.alertedMembers.length, 0);

  // 5. Dismiss & clear integrity events
  await req(`/api/admin/integrity/${overview.integrityEvents[0].id}`, { method: 'DELETE', headers: adminHeaders });
  const afterDel = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.equal(afterDel.integrityEvents.length, 1);
  await req('/api/admin/integrity/clear', { method: 'POST', headers: adminHeaders });
  const afterClear = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.equal(afterClear.integrityEvents.length, 0);

  // Ensure OfflineEve token is still valid (sanity)
  assert.ok(offlineGuy.token.startsWith('agf_'));

  db.close();
});

test('security hardening: CSP/Referrer headers, strict admin CORS, brute-force 429, webhook SSRF block, 8-device cap, and CSV formula escape', async () => {
  const db = createSqliteAdapter(':memory:');
  let now = Date.UTC(2026, 10, 29, 12, 0, 0);
  const app = createApp({
    db,
    adminKey: 'strong-admin-key',
    publicBaseUrl: 'https://sec.example.com',
    nowFn: () => now,
  });

  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://sec.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  // 1. HTML security headers (CSP, X-Frame-Options, Referrer-Policy) & valid inline JS syntax
  const htmlRes = await req('/');
  assert.equal(htmlRes.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(htmlRes.headers.get('x-frame-options'), 'DENY');
  assert.ok((htmlRes.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'"));
  const htmlText = await htmlRes.text();
  const scriptMatch = htmlText.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Dashboard HTML must include inline script');
  new Function(scriptMatch[1]);

  // 2. Admin routes do NOT emit wildcard Access-Control-Allow-Origin: *
  const adminHeaders = { 'X-Admin-Key': 'strong-admin-key', 'CF-Connecting-IP': '203.0.113.10' };
  const adminOk = await req('/api/admin/overview', { headers: adminHeaders });
  assert.equal(adminOk.status, 200);
  assert.equal(adminOk.headers.get('access-control-allow-origin'), null);

  // 3. Brute-force rate limit locks after 5 wrong attempts from same IP
  const attackerIp = { 'X-Admin-Key': 'wrong-guess', 'CF-Connecting-IP': '198.51.100.7' };
  for (let i = 0; i < 5; i++) {
    assert.equal((await req('/api/admin/overview', { headers: attackerIp })).status, 401);
  }
  const locked = await req('/api/admin/overview', { headers: { 'X-Admin-Key': 'strong-admin-key', 'CF-Connecting-IP': '198.51.100.7' } });
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('retry-after')) >= 1);

  // After lock expires, legitimate key succeeds
  now += 65_000;
  assert.equal(
    (await req('/api/admin/overview', { headers: { 'X-Admin-Key': 'strong-admin-key', 'CF-Connecting-IP': '198.51.100.7' } })).status,
    200,
  );

  // 4. Webhook SSRF & plain-HTTP rejection
  for (const badUrl of [
    'http://open.feishu.cn/hook',
    'https://127.0.0.1/internal',
    'https://169.254.169.254/latest/meta-data',
    'https://192.168.1.10/hook',
    'https://localhost:8080/hook',
  ]) {
    const r = await req('/api/admin/settings', { method: 'PATCH', headers: adminHeaders, body: { webhookUrl: badUrl } });
    assert.equal(r.status, 400, `Expected 400 for unsafe webhookUrl: ${badUrl}`);
  }
  const goodHook = await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/valid' },
  });
  assert.equal(goodHook.status, 200);

  // 5. CSV formula injection neutralization for member names starting with =, +, -, @
  const formulaMember = await (
    await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: '=SUM(A1:A2)' } })
  ).json();
  const csvRes = await req('/api/board/export.csv?period=today');
  const csvText = await csvRes.text();
  assert.ok(csvText.includes("'=SUM(A1:A2)"), `Expected formula prefix escape in CSV: ${csvText}`);

  // 6. Per-member 8-device ceiling blocks 9th deviceId with 429 and records device.limit integrity event
  for (let d = 1; d <= 8; d++) {
    const r = await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${formulaMember.token}` },
      body: { deviceId: `dev_${d}`, odometer: { dbFiles: 1, allTimeSteps: 1, allTimeTokens: 100 }, buckets: [] },
    });
    assert.equal(r.status, 200);
  }
  const ninth = await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${formulaMember.token}` },
    body: { deviceId: 'dev_9_flood', odometer: { dbFiles: 1, allTimeSteps: 1, allTimeTokens: 100 }, buckets: [] },
  });
  assert.equal(ninth.status, 429);
  const ov = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.ok(ov.integrityEvents.some((e) => e.kind === 'device.limit'));

  db.close();
});

test('Google Family Group rules: single family manager role, 6-member cap, and official terminology', async () => {
  const db = createSqliteAdapter(':memory:');
  const app = createApp({ db, adminKey: 'fam-mgr-key', publicBaseUrl: 'https://family.example.com' });
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://family.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  const adminHeaders = { 'X-Admin-Key': 'fam-mgr-key' };

  // Create 1 family manager + 5 family members (6 total)
  const m1 = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Alice', role: 'manager' } })).json();
  assert.equal(m1.member.role, 'manager');
  for (let i = 2; i <= 6; i++) {
    const res = await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: `Member-${i}` } });
    assert.equal(res.status, 201);
  }

  // 7th member is rejected by Google Family Group 6-member rule
  const seventh = await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Overflow-7' } });
  assert.equal(seventh.status, 400);

  // Promoting another member to family manager demotes the previous manager (only 1 manager allowed)
  const ov1 = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.equal(ov1.maxMembers, 6);
  const m2 = ov1.members.find((x) => x.name === 'Member-2');
  const promoteRes = await req(`/api/admin/members/${m2.id}`, { method: 'PATCH', headers: adminHeaders, body: { role: 'manager' } });
  assert.equal(promoteRes.status, 200);

  const board = await (await req('/api/board?period=today')).json();
  assert.equal(board.rules.maxMembers, 6);
  assert.equal(board.summary.maxMembers, 6);
  const managers = board.members.filter((x) => x.role === 'manager');
  assert.equal(managers.length, 1);
  assert.equal(managers[0].name, 'Member-2');

  // Verify dashboard uses official Google Family Group wording (no carpool slang)
  const html = await (await req('/')).text();
  assert.ok(html.includes('家庭组管理'));
  assert.ok(!html.includes('车主管理'));
  assert.ok(!html.includes('新增成员车位'));

  db.close();
});

test('Enhanced board insights: dailyTrend, cache efficiency, cycle pacing, credits runway, source filter, devices & plan split', async () => {
  const db = createSqliteAdapter(':memory:');
  const now = Date.UTC(2026, 10, 29, 10, 0, 0);
  const app = createApp({ db, adminKey: 'insights-key', publicBaseUrl: 'https://fam.example.com', nowFn: () => now });
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://fam.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  const adminHeaders = { 'X-Admin-Key': 'insights-key' };

  await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: { monthlyPlanCost: 240, monthlyPlanCurrency: 'USD', cycleResetDay: 1 },
  });

  const alice = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Alice', role: 'manager' } })).json();
  const bob = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Bob' } })).json();

  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alice.token}` },
    body: {
      deviceId: 'dev_alice_mac',
      buckets: [
        {
          hourMs: Date.UTC(2026, 10, 29, 9, 0, 0),
          source: 'cli',
          model: 'Gemini 4 Neon',
          inputTokens: 1_000_000,
          outputTokens: 100_000,
          cacheReadTokens: 9_000_000,
          steps: 10,
        },
      ],
    },
  });
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: {
      deviceId: 'dev_bob_ide',
      buckets: [
        {
          hourMs: Date.UTC(2026, 10, 28, 9, 0, 0),
          source: 'desktop',
          model: 'Gemini 4 Neon',
          inputTokens: 1_000_000,
          outputTokens: 100_000,
          cacheReadTokens: 0,
          steps: 5,
        },
      ],
    },
  });

  // Two credit snapshots 2 days apart -> 1000/day burn, 2000 remaining -> 2.0 days runway
  await db.run('INSERT INTO credit_snapshots (id, balance, note, recorded_at) VALUES (?, ?, ?, ?)', [
    'crd_1',
    4000,
    'prev',
    now - 2 * 86_400_000,
  ]);
  await req('/api/admin/credits', { method: 'POST', headers: adminHeaders, body: { balance: 2000, note: 'now' } });

  const board = await (await req('/api/board?period=7d')).json();
  assert.equal(board.dailyTrend.length, 7);
  assert.ok(board.cycleInfo.daysRemaining >= 1);
  assert.ok(board.cycleInfo.dailyAvgUsd > 0);
  assert.ok(board.tokensBreakdown.cacheHitPct > 80);
  assert.ok(board.tokensBreakdown.cacheSavedUsd > 20);
  assert.equal(board.creditsReconciliation.dailyBurnCredits, 1000);
  assert.equal(board.creditsReconciliation.estimatedDaysLeft, 2);

  // Plan split sums cleanly across spenders
  const splitSum = board.members.reduce((s, m) => s + m.estPlanSplit, 0);
  assert.ok(Math.abs(splitSum - 240) < 0.05);

  // Source filter isolates CLI vs Desktop IDE
  const cliOnly = await (await req('/api/board?period=7d&source=cli')).json();
  assert.equal(cliOnly.source, 'cli');
  assert.equal(cliOnly.members.find((m) => m.name === 'Bob').usedUsd, 0);
  assert.ok(cliOnly.members.find((m) => m.name === 'Alice').usedUsd > 0);

  // Member detail includes devices[] (masked to short #xxxx tag) and tokensBreakdown
  const detail = await (await req(`/api/board/member/${alice.member.id}?period=7d`)).json();
  assert.equal(detail.devices.length, 1);
  assert.equal(detail.devices[0].deviceId, '#_mac');
  assert.equal(detail.devices[0].deviceTag, '#_mac');
  assert.equal(JSON.stringify(detail).includes('dev_alice_mac'), false);
  assert.equal(detail.tokensBreakdown.cacheHitPct, 90);
  assert.ok(detail.tokensBreakdown.cacheSavedUsd > 20);

  // CSV includes Cache Hit % and Plan Split (USD) while keeping Member,Online prefix
  const csv = await (await req('/api/board/export.csv?period=7d')).text();
  assert.ok(csv.includes('Member,Online,'));
  assert.ok(csv.includes('Quota Share %'));
  assert.ok(csv.includes('Cache Hit %'));
  assert.ok(csv.includes('Plan Split (USD)'));

  db.close();
});

test('Percentage-first quota allocation: auto-equal split, mixed pinned + auto shares, 1-member non-alarm, relative over-share, and pool Credits mode', async () => {
  const db = createSqliteAdapter(':memory:');
  const now = Date.UTC(2026, 10, 29, 10, 0, 0);
  const app = createApp({ db, adminKey: 'pct-key', publicBaseUrl: 'https://pct.example.com', nowFn: () => now });
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://pct.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  const adminHeaders = { 'X-Admin-Key': 'pct-key' };

  // 1. Single member using $750 in relative mode -> 100% of 1-member group MUST be 'ok' (no false-alarm over-cap!)
  const solo = await (
    await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'SoloManager', role: 'manager' } })
  ).json();
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${solo.token}` },
    body: {
      deviceId: 'dev_solo',
      buckets: [
        {
          hourMs: Date.UTC(2026, 10, 29, 9, 0, 0),
          source: 'cli',
          model: 'Gemini 4 Neon',
          inputTokens: 20_000_000, // $60
          outputTokens: 0,
          cacheReadTokens: 0,
          steps: 40,
        },
      ],
    },
  });
  const boardSolo = await (await req('/api/board?period=today')).json();
  assert.equal(boardSolo.summary.quotaMode, 'relative');
  assert.equal(boardSolo.summary.overQuotaCount, 0);
  assert.equal(boardSolo.members[0].quotaPct, 100);
  assert.equal(boardSolo.members[0].isAutoQuota, true);
  assert.equal(boardSolo.members[0].sharePct, 100);
  assert.equal(boardSolo.members[0].quotaStatus, 'ok');

  // 2. Add 3 more members: pin SoloManager at 40%, leave 3 unset -> remaining 60% splits equally into 20% each!
  await req(`/api/admin/members/${solo.member.id}`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: { quotaPct: 40 },
  });
  const m2 = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Mem2' } })).json();
  const m3 = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Mem3' } })).json();
  const m4 = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Mem4' } })).json();
  assert.equal(m2.member.quotaPct, null);

  // Sync $20 each for Mem2, Mem3, Mem4 -> Total = $60 + $20 + $20 + $20 = $120
  // SoloManager share = 50% vs 40% quota (125% -> warn); Mem2/3/4 share = 16.7% vs 20% quota (83.5% -> ok)
  for (const [idx, mem] of [[2, m2], [3, m3], [4, m4]]) {
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${mem.token}` },
      body: {
        deviceId: `dev_m${idx}`,
        buckets: [
          {
            hourMs: Date.UTC(2026, 10, 29, 9, 0, 0),
            source: 'desktop',
            model: 'Model #9999', // $2 / 1M input -> 10M input = $20
            inputTokens: 10_000_000,
            outputTokens: 0,
            cacheReadTokens: 0,
            steps: 10,
          },
        ],
      },
    });
  }

  const boardRel = await (await req('/api/board?period=today')).json();
  const soloRow = boardRel.members.find((m) => m.name === 'SoloManager');
  const m2Row = boardRel.members.find((m) => m.name === 'Mem2');
  assert.equal(soloRow.quotaPct, 40);
  assert.equal(soloRow.isAutoQuota, false);
  assert.equal(soloRow.sharePct, 50);
  assert.equal(soloRow.quotaStatus, 'warn'); // 50 / 40 = 125% -> warn
  assert.equal(m2Row.quotaPct, 20);
  assert.equal(m2Row.isAutoQuota, true);
  assert.equal(m2Row.quotaStatus, 'ok');

  // 3. Switch to Shared Pool Credits mode (poolTotalCredits = 25,000, creditsPerUsd = 100 -> $250 pool)
  // SoloManager owns 40% = 10,000 Credits ($100) and used $60 (6,000 Credits) -> quotaUsedPct = 60% ('ok'), poolUsedPct = 24%
  await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: { poolTotalCredits: 25000, creditsPerUsd: 100 },
  });
  const boardPool = await (await req('/api/board?period=today')).json();
  assert.equal(boardPool.summary.quotaMode, 'pool');
  assert.equal(boardPool.summary.poolTotalCredits, 25000);
  assert.equal(boardPool.summary.poolUsedPct, 48); // $120 * 100 = 12,000 / 25,000 = 48%
  const soloPoolRow = boardPool.members.find((m) => m.name === 'SoloManager');
  assert.equal(soloPoolRow.quotaUsedPct, 60);
  assert.equal(soloPoolRow.poolUsedPct, 24);
  assert.equal(soloPoolRow.quotaStatus, 'ok');

  // Member detail exposes multi-window percentage quota object
  const detail = await (await req(`/api/board/member/${solo.member.id}?period=today`)).json();
  assert.equal(detail.quota.quotaMode, 'pool');
  assert.equal(detail.quota.quotaPct, 40);
  assert.equal(detail.quota.today.quotaUsedPct, 60);

  db.close();
});

test('Google Family email SHA-256 binding: skips non-family sync buckets, masks email by default and honors the explicit full-display setting', async () => {
  const { hashEmailSha256, decodeInviteInput } = await import('../packages/core/src/index.mjs');
  const db = createSqliteAdapter(':memory:');
  const now = Date.UTC(2026, 10, 29, 11, 0, 0);
  const hourMs = Date.UTC(2026, 10, 29, 10, 0, 0);
  const app = createApp({
    db,
    adminKey: 'fam-acct-key',
    publicBaseUrl: 'https://fam.example.com',
    nowFn: () => now,
  });
  const adminHeaders = { 'X-Admin-Key': 'fam-acct-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://fam.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  const expectedHash = hashEmailSha256('Alice.Member@gmail.com');
  const wrongHash = hashEmailSha256('other.account@gmail.com');

  // 1. Invalid email rejected cleanly
  const badEmail = await req('/api/admin/members', {
    method: 'POST',
    headers: adminHeaders,
    body: { name: 'Bad', email: 'not-an-email' },
  });
  assert.equal(badEmail.status, 400);

  // 2. Create member with bound Google Family email -> invite embeds SHA-256 hash, admin overview shows masked hint only
  const created = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Alice', role: 'member', email: 'Alice.Member@gmail.com' },
    })
  ).json();
  assert.equal(created.member.accountBound, true);
  assert.equal(created.member.emailHint, 'al***@gmail.com');
  assert.equal(decodeInviteInput(created.inviteUri).expectedEmailHash, expectedHash);

  // 3. Sync from non-family Google account (`wrongHash`) -> server rejects/skips buckets and marks status = 'mismatch'
  const mismatchSync = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${created.token}` },
      body: {
        deviceId: 'dev_alice_mac',
        account: { emailHash: wrongHash, source: 'cli-token', status: 'mismatch' },
        buckets: [
          {
            hourMs,
            source: 'cli',
            model: 'Gemini 4 Neon',
            inputTokens: 1_000_000,
            outputTokens: 100_000,
            cacheReadTokens: 0,
            steps: 10,
          },
        ],
      },
    })
  ).json();
  assert.equal(mismatchSync.ok, true);
  assert.equal(mismatchSync.acceptedBuckets, 0);
  assert.equal(mismatchSync.pausedByAccountMismatch, true);
  assert.equal(mismatchSync.member.accountStatus, 'mismatch');
  assert.equal(mismatchSync.member.expectedEmailHash, expectedHash);
  assert.equal(mismatchSync.member.dailyUsedUsd, 0);

  // The default public response masks email and omits the stored fingerprint.
  const boardMismatch = await (await req('/api/board?period=today')).json();
  const aliceMismatch = boardMismatch.members[0];
  assert.equal(aliceMismatch.accountBound, true);
  assert.equal(aliceMismatch.email, 'al***@gmail.com');
  assert.equal(aliceMismatch.emailHint, 'al***@gmail.com');
  assert.equal(aliceMismatch.accountStatus, 'mismatch');
  assert.equal(aliceMismatch.usedUsd, 0);
  assert.equal(boardMismatch.rules.maskPublicEmail, true);
  const rawBoardStr = JSON.stringify(boardMismatch);
  assert.equal(rawBoardStr.includes(expectedHash), false);

  assert.equal(rawBoardStr.includes('alice.member@gmail.com'), false);
  const maskOff = await req('/api/admin/settings', { method: 'PATCH', headers: adminHeaders, body: { maskPublicEmail: false } });
  assert.equal(maskOff.status, 200);
  const boardOpen = await (await req('/api/board')).json();
  assert.equal(boardOpen.rules.maskPublicEmail, false);
  assert.equal(boardOpen.members[0].email, 'alice.member@gmail.com');

  // 5. Switch to bound family email (`expectedHash`) -> server accepts buckets and flips status to 'verified'
  const verifiedSync = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${created.token}` },
      body: {
        deviceId: 'dev_alice_mac',
        account: { emailHash: expectedHash, source: 'cli-token', status: 'verified' },
        buckets: [
          {
            hourMs,
            source: 'cli',
            model: 'Gemini 4 Neon',
            inputTokens: 500_000,
            outputTokens: 0,
            cacheReadTokens: 0,
            steps: 4,
          },
        ],
      },
    })
  ).json();
  assert.equal(verifiedSync.acceptedBuckets, 1);
  assert.equal(verifiedSync.pausedByAccountMismatch, false);
  assert.equal(verifiedSync.member.accountStatus, 'verified');
  assert.equal(verifiedSync.member.dailyUsedUsd, 1.5);

  // 6. Admin can unbind email via "-" without losing historical family usage
  const unbindRes = await (
    await req(`/api/admin/members/${created.member.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: { email: '-' },
    })
  ).json();
  assert.equal(unbindRes.accountBound, false);
  assert.equal(unbindRes.accountStatus, 'unbound');

  db.close();
});

test('3-Tier Dynamic Pricing Engine: live models.dev sync + Tier 1 customPricing dynamically re-prices historical buckets', async () => {
  const db = createSqliteAdapter(':memory:');
  const now = Date.UTC(2026, 10, 29, 12, 0, 0);
  const hourMs = Date.UTC(2026, 10, 29, 11, 0, 0);

  const mockModelsDev = {
    google: {
      models: {
        'gemini-4-hydrogen': { name: 'Gemini 4 Hydrogen', cost: { input: 1.0, output: 5.0, cache_read: 0.05 } },
        'gemini-4-neon': { name: 'Gemini 4 Neon', cost: { input: 3.0, output: 15.0, cache_read: 0.15 } },
        'gemini-4-carbon': { name: 'Gemini 4 Carbon', cost: { input: 2.0, output: 10.0, cache_read: 0.1 } },
        'gemini-4-argon': { name: 'Gemini 4 Argon', cost: { input: 2.0, output: 10.0, cache_read: 0.1 } },
        'gemini-3.8-flash': { name: 'Gemini 3.8 Flash', cost: { input: 0.75, output: 3.75, cache_read: 0.075 } },
      },
    },
  };

  const mockFetch = async (url) => {
    assert.match(String(url), /models\.dev/);
    return new Response(JSON.stringify(mockModelsDev), {
      status: 200,
      headers: { 'Content-Type': 'application/json', ETag: '"v-test-1"' },
    });
  };

  const app = createApp({
    db,
    adminKey: 'pricing-admin-key',
    publicBaseUrl: 'https://fam.example.com',
    nowFn: () => now,
    fetchFn: mockFetch,
  });
  const adminHeaders = { 'X-Admin-Key': 'pricing-admin-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://fam.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  // 1. Create member & sync 1M input + 200k output + 4M cacheRead on Gemini 4 Hydrogen
  // Tier 3 builtin rate ($1.5 / $7.5 / $0.075): 1.5 + 1.5 + 0.3 = $3.30
  const created = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Pricer', role: 'manager' },
    })
  ).json();

  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${created.token}` },
    body: {
      deviceId: 'dev_pricer',
      buckets: [
        {
          hourMs,
          source: 'desktop',
          model: 'Gemini 4 Hydrogen',
          inputTokens: 1_000_000,
          outputTokens: 200_000,
          cacheReadTokens: 4_000_000,
          steps: 5,
        },
      ],
    },
  });

  const boardBuiltin = await (await req('/api/board?period=today')).json();
  assert.equal(boardBuiltin.rules.pricingSource, 'builtin');
  assert.equal(boardBuiltin.summary.totalUsd, 3.3);

  // 2. Sync Tier 2 models.dev cache ($1.0 / $5.0 / $0.05) -> existing bucket dynamically re-prices to 1.0 + 1.0 + 0.2 = $2.20
  const syncRes = await (
    await req('/api/admin/pricing-sync', {
      method: 'POST',
      headers: adminHeaders,
      body: { source: 'models.dev' },
    })
  ).json();
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.source, 'models.dev');
  assert.equal(syncRes.count, 5);

  const boardCached = await (await req('/api/board?period=today')).json();
  assert.equal(boardCached.rules.pricingSource, 'models.dev');
  assert.equal(boardCached.rules.pricingCount, 5);
  assert.equal(boardCached.summary.totalUsd, 2.2);

  // 3. Tier 1 admin customPricing override ($2.0 / $8.0 / $0.1) beats Tier 2 cache -> 2.0 + 1.6 + 0.4 = $4.00
  await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: {
      customPricing: {
        'gemini-4-hydrogen': { input: 2.0, output: 8.0, cacheRead: 0.1 },
      },
    },
  });
  const boardCustom = await (await req('/api/board?period=today')).json();
  assert.equal(boardCustom.summary.totalUsd, 4.0);

  // 4. Clearing customPricing falls back cleanly to Tier 2 models.dev cache ($2.20)
  await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: { customPricing: null },
  });
  const boardFallback = await (await req('/api/board?period=today')).json();
  assert.equal(boardFallback.summary.totalUsd, 2.2);

  db.close();
});

test('Custom date range & yesterday window: filters both lower and upper bounds across board, detail, and CSV', async () => {
  const db = createSqliteAdapter(':memory:');
  // 2026-11-30 12:00 UTC+8 = 2026-11-30 04:00 UTC
  const now = Date.UTC(2026, 10, 30, 4, 0, 0);
  const app = createApp({
    db,
    adminKey: 'range-admin-key',
    publicBaseUrl: 'https://fam.example.com',
    nowFn: () => now,
  });
  const adminHeaders = { 'X-Admin-Key': 'range-admin-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://fam.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  const created = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Ranger', role: 'manager' },
    })
  ).json();

  // Seed 3 distinct UTC+8 days:
  // Nov 27 10:00 UTC+8 = Nov 27 02:00 UTC -> 1M input Gemini 4 Neon = $3.00
  // Nov 29 14:00 UTC+8 = Nov 29 06:00 UTC (yesterday) -> 2M input Gemini 4 Neon = $6.00
  // Nov 30 10:00 UTC+8 = Nov 30 02:00 UTC (today) -> 3M input Gemini 4 Neon = $9.00
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${created.token}` },
    body: {
      deviceId: 'dev_ranger',
      buckets: [
        { hourMs: Date.UTC(2026, 10, 27, 2, 0, 0), source: 'cli', model: 'Gemini 4 Neon', inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, steps: 1 },
        { hourMs: Date.UTC(2026, 10, 29, 6, 0, 0), source: 'cli', model: 'Gemini 4 Neon', inputTokens: 2_000_000, outputTokens: 0, cacheReadTokens: 0, steps: 2 },
        { hourMs: Date.UTC(2026, 10, 30, 2, 0, 0), source: 'cli', model: 'Gemini 4 Neon', inputTokens: 3_000_000, outputTokens: 0, cacheReadTokens: 0, steps: 3 },
      ],
    },
  });

  // 1. Yesterday excludes today ($9) and Nov 27 ($3) -> exact $6.00 and 24h slots for Nov 29
  const yest = await (await req('/api/board?period=yesterday')).json();
  assert.equal(yest.period, 'yesterday');
  assert.equal(yest.window.fromDate, '2026-11-29');
  assert.equal(yest.window.toDate, '2026-11-29');
  assert.equal(yest.window.days, 1);
  assert.equal(yest.summary.totalUsd, 6);
  assert.equal(yest.hourly.length, 24);
  assert.equal(yest.hourly.reduce((s, h) => s + h.usd, 0), 6);

  // 2. Custom range Nov 27..Nov 29 (even passed reversed!) includes Nov 27 ($3) + Nov 29 ($6) = $9, excludes today ($9)
  const custom = await (await req('/api/board?period=custom&from=2026-11-29&to=2026-11-27')).json();
  assert.equal(custom.period, 'custom');
  assert.equal(custom.window.fromDate, '2026-11-27');
  assert.equal(custom.window.toDate, '2026-11-29');
  assert.equal(custom.window.days, 3);
  assert.equal(custom.summary.totalUsd, 9);
  assert.equal(custom.dailyTrend.length, 3);

  // 3. Member detail and CSV export respect custom from..to range
  const detail = await (await req(`/api/board/member/${created.member.id}?period=custom&from=2026-11-27&to=2026-11-28`)).json();
  assert.equal(detail.periodUsd, 3);

  const csvRes = await req('/api/board/export.csv?period=custom&from=2026-11-27&to=2026-11-29');
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers.get('content-disposition') || '', /agy-family-2026-11-27_2026-11-29\.csv/);

  // 4. Clean title & SVG favicon served on /favicon.svg and /favicon.ico
  const htmlRes = await req('/');
  const html = await htmlRes.text();
  assert.equal(htmlRes.status, 200);
  assert.ok(html.includes('<title>Antigravity 家庭组</title>'));
  assert.ok(html.includes('rel="icon" type="image/svg+xml"'));
  const favSvg = await req('/favicon.svg');
  assert.equal(favSvg.status, 200);
  assert.match(favSvg.headers.get('content-type') || '', /image\/svg\+xml/);
  assert.ok((await favSvg.text()).includes('#f54e00'));
  const favIco = await req('/favicon.ico');
  assert.equal(favIco.status, 200);

  // 5. Analytics enrichments: period-over-period comparison, stacked byMember, model rate, thinking tokens, auto-distinct colors, pricingTable
  const todayBoard = await (await req('/api/board?period=today')).json();
  assert.equal(todayBoard.summary.totalUsd, 9);
  assert.equal(todayBoard.comparison.labelKey, 'yesterday');
  assert.equal(todayBoard.comparison.prevTotalUsd, 6);
  assert.equal(todayBoard.comparison.deltaUsdPct, 50); // ($9 - $6) / $6 = +50%
  assert.ok(todayBoard.modelBreakdown[0].rate && todayBoard.modelBreakdown[0].rate.input === 3);
  assert.equal(todayBoard.tokensBreakdown.inputUsd, 9);
  assert.ok(todayBoard.hourly.some((h) => Array.isArray(h.byMember) && h.byMember.length === 1 && h.byMember[0].name === 'Ranger'));

  const mem2 = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Second', role: 'member' },
    })
  ).json();
  assert.notEqual(mem2.member.color, created.member.color);

  const overview = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.ok(typeof overview.serverVersion === 'string' && overview.serverVersion.length > 0);
  assert.ok(Array.isArray(overview.pricingTable) && overview.pricingTable.length >= 20);

  db.close();
});

test('device & IP telemetry: masks IP by default on board and detail, and honors the explicit full-display setting', async () => {
  const db = createSqliteAdapter(':memory:');
  const now = Date.UTC(2026, 10, 30, 8, 0, 0);
  const app = createApp({
    db,
    adminKey: 'dev-ip-key',
    publicBaseUrl: 'https://devip.example.com',
    nowFn: () => now,
  });
  const adminHeaders = { 'X-Admin-Key': 'dev-ip-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://devip.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  const created = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'TeleUser', role: 'manager' },
    })
  ).json();

  // Sync from Device 1 (macOS, IPv4, US) with usage buckets
  const s1 = await req('/api/sync', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${created.token}`,
      'CF-Connecting-IP': '203.0.113.42',
      'cf-ipcountry': 'US',
    },
    body: {
      deviceId: 'dev_macbook_abcd',
      client: { kind: 'cli', version: '0.3.1', platform: 'macOS' },
      buckets: [
        {
          hourMs: Date.UTC(2026, 10, 30, 7, 0, 0),
          source: 'cli',
          model: 'Gemini 4 Neon',
          inputTokens: 1_000_000,
          outputTokens: 0,
          cacheReadTokens: 0,
          steps: 2,
        },
      ],
    },
  });
  assert.equal(s1.status, 200);

  // Sync heartbeat-only (0 buckets) from Device 2 (Windows, IPv6, JP)
  const s2 = await req('/api/sync', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${created.token}`,
      'CF-Connecting-IP': '2001:db8:85a3::8a2e:370:7334',
      'cf-ipcountry': 'JP',
    },
    body: {
      deviceId: 'dev_winpc_9876',
      client: { kind: 'extension', version: '0.3.1', platform: 'win32' },
      buckets: [],
    },
  });
  assert.equal(s2.status, 200);

  // 1. Admin overview exposes full connecting IP, normalized OS platform, and country for both devices
  const overview = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  const adminMember = overview.members.find((m) => m.id === created.member.id);
  assert.equal(adminMember.devices.length, 2);
  const macDev = adminMember.devices.find((d) => d.deviceId === 'dev_macbook_abcd');
  const winDev = adminMember.devices.find((d) => d.deviceId === 'dev_winpc_9876');
  assert.equal(macDev.lastIp, '203.0.113.42');
  assert.equal(macDev.lastCountry, 'US');
  assert.equal(macDev.platform, 'macOS');
  assert.equal(macDev.clientVersion, '0.3.1');
  assert.equal(winDev.lastIp, '2001:db8:85a3::8a2e:370:7334');
  assert.equal(winDev.lastCountry, 'JP');
  assert.equal(winDev.platform, 'Windows');

  const board = await (await req('/api/board?period=today')).json();
  assert.equal(board.rules.maskPublicIp, true);
  const boardStr = JSON.stringify(board);
  assert.equal(boardStr.includes('203.0.113.42'), false);
  assert.equal(boardStr.includes('8a2e:370:7334'), false);
  assert.equal(boardStr.includes('dev_macbook_abcd'), false);
  const pubRow = board.members.find((m) => m.id === created.member.id);
  assert.equal(pubRow.deviceCount, 2);
  assert.ok(['#abcd', '#9876'].includes(pubRow.lastDeviceTag));
  assert.equal(pubRow.isNewDevice, true);
  assert.equal(pubRow.lastCity, '');
  assert.equal(pubRow.recentDevices.length, 2);
  assert.ok(['macOS', 'Windows'].includes(pubRow.lastPlatform));
  assert.ok(['203.0.*.*', '2001:db8:*:*'].includes(pubRow.lastMaskedIp));

  const detail = await (await req(`/api/board/member/${created.member.id}?period=today`)).json();
  const detailStr = JSON.stringify(detail);
  assert.equal(detailStr.includes('203.0.113.42'), false);
  assert.equal(detailStr.includes('8a2e:370:7334'), false);
  assert.equal(detailStr.includes('dev_macbook_abcd'), false);
  assert.equal(detailStr.includes('dev_winpc_9876'), false);
  assert.equal(detail.devices.length, 2);
  const pubMac = detail.devices.find((d) => d.deviceTag === '#abcd');
  const pubWin = detail.devices.find((d) => d.deviceTag === '#9876');
  assert.equal(pubMac.deviceId, '#abcd');
  assert.equal(pubMac.maskedIp, '203.0.*.*');
  assert.equal(pubMac.country, 'US');
  assert.equal(pubMac.platform, 'macOS');
  assert.equal(pubWin.deviceId, '#9876');
  assert.equal(pubWin.maskedIp, '2001:db8:*:*');
  assert.equal(pubWin.country, 'JP');
  assert.equal(pubWin.platform, 'Windows');

  const maskOff = await req('/api/admin/settings', { method: 'PATCH', headers: adminHeaders, body: { maskPublicIp: false } });
  assert.equal(maskOff.status, 200);
  const boardOpen = await (await req('/api/board?period=today')).json();
  assert.equal(boardOpen.rules.maskPublicIp, false);
  assert.equal(JSON.stringify(boardOpen).includes('dev_macbook_abcd'), false);
  const pubRowOpen = boardOpen.members.find((m) => m.id === created.member.id);
  assert.equal(pubRowOpen.deviceCount, 2);
  assert.ok(['macOS', 'Windows'].includes(pubRowOpen.lastPlatform));
  assert.ok(['203.0.113.42', '2001:db8:85a3::8a2e:370:7334'].includes(pubRowOpen.lastMaskedIp));

  const detailOpen = await (await req(`/api/board/member/${created.member.id}?period=today`)).json();
  assert.equal(detailOpen.devices.find((d) => d.deviceTag === '#abcd').maskedIp, '203.0.113.42');
  assert.equal(detailOpen.devices.find((d) => d.deviceTag === '#9876').maskedIp, '2001:db8:85a3::8a2e:370:7334');

  // 4. Deleting member cleans up member_devices rows
  const delRes = await req(`/api/admin/members/${created.member.id}`, { method: 'DELETE', headers: adminHeaders });
  assert.equal(delRes.status, 200);
  const remainingDevs = await db.all('SELECT * FROM member_devices WHERE member_id = ?', [created.member.id]);
  assert.equal(remainingDevs.length, 0);

  db.close();
});

test('master subscription quota: only manager or admin API updates master quota, auto-resets expired windows, and alerts when low', async () => {
  const db = createSqliteAdapter(':memory:');
  const webhooks = [];
  const mockFetch = async (url, opts) => {
    webhooks.push({ url, body: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  let now = Date.UTC(2026, 10, 30, 12, 0, 0);
  const app = createApp({
    db,
    adminKey: 'mq-admin-key',
    publicBaseUrl: 'https://master.example.com',
    fetchFn: mockFetch,
    nowFn: () => now,
  });
  const adminHeaders = { 'X-Admin-Key': 'mq-admin-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://master.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/master-test' },
  });

  const mgr = await (
    await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Owner', role: 'manager' } })
  ).json();
  const mem = await (
    await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Guest', role: 'member' } })
  ).json();

  // 1. Regular member sending subscriptionQuota MUST NOT overwrite master quota
  const guestSync = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${mem.token}` },
      body: {
        deviceId: 'guest_dev',
        buckets: [],
        subscriptionQuota: {
          planTier: 'Free',
          buckets: { 'gemini-5h': { remainingFraction: 0.1 }, 'gemini-weekly': { remainingFraction: 0.1 } },
        },
      },
    })
  ).json();
  assert.equal(guestSync.masterQuotaUpdated, false);
  assert.equal(guestSync.masterSubscriptionQuota.configured, false);

  // 2. Manager (主号) sending subscriptionQuota updates master quota on board & admin overview
  const mgrSync = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgr.token}` },
      body: {
        deviceId: 'mgr_dev',
        buckets: [],
        subscriptionQuota: {
          planTier: 'ULTRA',
          accountLabel: 'ow***@gmail.com',
          source: 'agy-bar',
          observedAt: now - 60_000,
          buckets: {
            'gemini-5h': { remainingFraction: 0.8, resetTime: new Date(now + 2 * 3_600_000).toISOString() },
            'gemini-weekly': { remainingFraction: 0.385, resetTime: new Date(now + 3 * 86_400_000).toISOString() },
            '3p-5h': { remainingFraction: 1 },
            '3p-weekly': { remainingFraction: 1 },
          },
        },
      },
    })
  ).json();
  assert.equal(mgrSync.masterQuotaUpdated, true);
  assert.equal(mgrSync.masterSubscriptionQuota.configured, true);
  assert.equal(mgrSync.masterSubscriptionQuota.planTier, 'Google AI Ultra');
  assert.equal(mgrSync.masterSubscriptionQuota.gemini.fiveHourPct, 80);
  assert.equal(mgrSync.masterSubscriptionQuota.gemini.weeklyPct, 38.5);
  assert.equal(webhooks.length, 0);

  const board = await (await req('/api/board?period=today')).json();
  assert.equal(board.masterSubscriptionQuota.configured, true);
  assert.equal(board.masterSubscriptionQuota.planTier, 'Google AI Ultra');
  assert.equal(board.masterSubscriptionQuota.gemini.fiveHourPct, 80);
  assert.equal(board.masterSubscriptionQuota.gemini.weeklyPct, 38.5);
  assert.equal(board.masterSubscriptionQuota.thirdParty.weeklyPct, 100);

  // 3. Advancing past 5h reset auto-normalizes gemini-5h to 100% while keeping weekly at 38.5%
  now += 3 * 3_600_000;
  const boardAfterReset = await (await req('/api/board?period=today')).json();
  assert.equal(boardAfterReset.masterSubscriptionQuota.gemini.fiveHourPct, 100);
  assert.equal(boardAfterReset.masterSubscriptionQuota.gemini.weeklyPct, 38.5);

  // 4. Admin direct endpoint (`POST /api/admin/master-quota`) supports headless master sync & triggers low-quota webhook when weekly <= 15%
  const lowRes = await (
    await req('/api/admin/master-quota', {
      method: 'POST',
      headers: adminHeaders,
      body: {
        planTier: 'Google AI Ultra',
        source: 'agy-bar-refresh',
        gemini5hPct: 25,
        geminiWeeklyPct: 12,
        geminiWeeklyResetAt: now + 2 * 86_400_000,
        thirdParty5hPct: 100,
        thirdPartyWeeklyPct: 100,
      },
    })
  ).json();
  assert.equal(lowRes.ok, true);
  assert.equal(lowRes.masterSubscriptionQuota.status, 'low');
  assert.equal(lowRes.masterSubscriptionQuota.gemini.weeklyPct, 12);
  assert.equal(webhooks.length, 1);
  assert.ok(webhooks[0].body.content.text.includes('12%'));

  // 4b. When manager has a bound email, mismatched emailHash on /api/admin/master-quota (409) or /api/sync MUST NOT overwrite master quota
  const { hashEmailSha256 } = await import('../packages/core/src/index.mjs');
  const patchMgr = await req(`/api/admin/members/${mgr.member.id}`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: { email: 'xyy4718@gmail.com' },
  });
  assert.equal(patchMgr.status, 200);
  const wrongAcctHash = hashEmailSha256('xy060734@gmail.com');
  const rightAcctHash = hashEmailSha256('xyy4718@gmail.com');

  const wrongAdminPush = await req('/api/admin/master-quota', {
    method: 'POST',
    headers: adminHeaders,
    body: {
      emailHash: wrongAcctHash,
      planTier: 'Free',
      accountLabel: 'xy***@gmail.com',
      gemini5hPct: 99,
      geminiWeeklyPct: 99,
    },
  });
  assert.equal(wrongAdminPush.status, 409);

  const wrongSyncPush = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgr.token}` },
      body: {
        deviceId: 'mgr_dev',
        account: { emailHash: wrongAcctHash, source: 'cli-token' },
        buckets: [],
        subscriptionQuota: {
          emailHash: wrongAcctHash,
          isMasterExplicit: true,
          planTier: 'Free',
          gemini5hPct: 99,
          geminiWeeklyPct: 99,
        },
      },
    })
  ).json();
  assert.equal(wrongSyncPush.masterQuotaUpdated, false);
  assert.equal(wrongSyncPush.masterSubscriptionQuota.planTier, 'Google AI Ultra');
  assert.equal(wrongSyncPush.masterSubscriptionQuota.gemini.weeklyPct, 12);

  const rightAdminPush = await req('/api/admin/master-quota', {
    method: 'POST',
    headers: adminHeaders,
    body: {
      emailHash: rightAcctHash,
      planTier: 'Google AI Pro',
      gemini5hPct: 66,
      geminiWeeklyPct: 77,
    },
  });
  assert.equal(rightAdminPush.status, 200);
  const rightJson = await rightAdminPush.json();
  assert.equal(rightJson.masterSubscriptionQuota.planTier, 'Google AI Pro');
  assert.equal(rightJson.masterSubscriptionQuota.gemini.fiveHourPct, 66);

  // 5. HTML exposes Master Subscription Quota UI, auto-refresh selector (default 30s), and DELETE clears it cleanly
  const html = await (await req('/')).text();
  assert.ok(html.includes('masterQuotaBtn'));
  assert.ok(html.includes('pane-master'));
  assert.ok(html.includes('id="autoRefreshSelect"'));
  assert.ok(html.includes('<option value="30" selected>30s</option>'));

  const clr = await (await req('/api/admin/master-quota', { method: 'DELETE', headers: adminHeaders })).json();
  assert.equal(clr.masterSubscriptionQuota.configured, false);

  db.close();
});

test('collaborative family quota reconciliation: verified members sync shared pool while master is idle, monotonic anti-rollback and tier outlier guard work cleanly', async () => {
  const { hashEmailSha256 } = await import('../packages/core/src/index.mjs');
  const db = createSqliteAdapter(':memory:');
  let now = Date.UTC(2026, 11, 1, 10, 0, 0);
  const app = createApp({
    db,
    adminKey: 'collab-quota-key',
    publicBaseUrl: 'https://collab.example.com',
    nowFn: () => now,
  });
  const adminHeaders = { 'X-Admin-Key': 'collab-quota-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://collab.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  const mgr = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'xy', role: 'manager', email: 'xyy4718@gmail.com' },
    })
  ).json();
  const memA = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'lkj', role: 'member', email: 'lkj@gmail.com' },
    })
  ).json();
  const memB = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'bob', role: 'member', email: 'bob@gmail.com' },
    })
  ).json();

  const lkjHash = hashEmailSha256('lkj@gmail.com');
  const bobHash = hashEmailSha256('bob@gmail.com');
  const wrongHash = hashEmailSha256('xy060734@gmail.com');
  const reset5hIso = new Date(now + 4 * 3_600_000).toISOString();
  const resetWkIso = new Date(now + 6 * 86_400_000).toISOString();

  // 1. Manager is logged into another personal account (mismatch) -> MUST NOT pollute shared pool
  const mgrWrong = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${mgr.token}` },
      body: {
        deviceId: 'dev_xy',
        account: { emailHash: wrongHash, source: 'cli-token' },
        buckets: [],
        subscriptionQuota: {
          emailHash: wrongHash,
          planTier: 'Google AI Ultra',
          buckets: { 'gemini-5h': { remainingFraction: 0.9, resetTime: reset5hIso } },
        },
      },
    })
  ).json();
  assert.equal(mgrWrong.masterSubscriptionQuota.configured, false);

  // 2. Verified family member `lkj` syncs -> shared family pool immediately updates collaboratively even though master is idle!
  const lkjSync = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${memA.token}` },
      body: {
        deviceId: 'dev_lkj',
        account: { emailHash: lkjHash, source: 'cli-token' },
        buckets: [],
        subscriptionQuota: {
          emailHash: lkjHash,
          planTier: 'Google AI Pro',
          observedAt: now,
          buckets: {
            'gemini-5h': { remainingFraction: 0.74, resetTime: reset5hIso },
            'gemini-weekly': { remainingFraction: 0.81, resetTime: resetWkIso },
            '3p-5h': { remainingFraction: 1 },
            '3p-weekly': { remainingFraction: 1 },
          },
        },
      },
    })
  ).json();
  assert.equal(lkjSync.masterQuotaUpdated, true);
  assert.equal(lkjSync.masterSubscriptionQuota.configured, true);
  assert.equal(lkjSync.masterSubscriptionQuota.syncMode, 'collaborative');
  assert.equal(lkjSync.masterSubscriptionQuota.accountLabel, 'xy***@gmail.com');
  assert.equal(JSON.stringify(lkjSync).includes('xyy4718@gmail.com'), false);
  assert.equal(lkjSync.masterSubscriptionQuota.planTier, 'Google AI Pro');
  assert.equal(lkjSync.masterSubscriptionQuota.gemini.fiveHourPct, 74);
  assert.equal(lkjSync.masterSubscriptionQuota.gemini.weeklyPct, 81);
  assert.equal(lkjSync.masterSubscriptionQuota.latestContributorName, 'lkj');

  // 3. Verified member `bob` sends a STALE higher 82% in the SAME 5h reset window -> monotonic guard keeps 74% (no rollback!)
  now += 60_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${memB.token}` },
    body: {
      deviceId: 'dev_bob',
      account: { emailHash: bobHash, source: 'cli-token' },
      buckets: [],
      subscriptionQuota: {
        emailHash: bobHash,
        planTier: 'Google AI Pro',
        observedAt: now,
        buckets: {
          'gemini-5h': { remainingFraction: 0.82, resetTime: reset5hIso },
          'gemini-weekly': { remainingFraction: 0.85, resetTime: resetWkIso },
        },
      },
    },
  });
  const board1 = await (await req('/api/board?period=today')).json();
  assert.equal(board1.masterSubscriptionQuota.gemini.fiveHourPct, 74);
  assert.equal(board1.masterSubscriptionQuota.gemini.weeklyPct, 81);
  assert.equal(board1.masterSubscriptionQuota.contributorCount, 2);
  assert.equal(board1.masterSubscriptionQuota.accountLabel, 'xy***@gmail.com');
  const lkjRow = board1.members.find((m) => m.name === 'lkj');
  const bobRow = board1.members.find((m) => m.name === 'bob');
  assert.equal(lkjRow.subscriptionQuota.gemini.fiveHourPct, 74);
  assert.equal(bobRow.subscriptionQuota.gemini.fiveHourPct, 82);

  // 4. `bob` consumes more and reports 65% in same window -> reconciler drops cleanly to 65%
  now += 60_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${memB.token}` },
    body: {
      deviceId: 'dev_bob',
      account: { emailHash: bobHash, source: 'cli-token' },
      buckets: [],
      subscriptionQuota: {
        emailHash: bobHash,
        planTier: 'Google AI Pro',
        observedAt: now,
        buckets: {
          'gemini-5h': { remainingFraction: 0.65, resetTime: reset5hIso },
          'gemini-weekly': { remainingFraction: 0.79, resetTime: resetWkIso },
        },
      },
    },
  });
  const board2 = await (await req('/api/board?period=today')).json();
  assert.equal(board2.masterSubscriptionQuota.gemini.fiveHourPct, 65);
  assert.equal(board2.masterSubscriptionQuota.gemini.weeklyPct, 79);

  // 5. Manager later syncs `60%` -> syncMode upgrades to 'reconciled' with all 3 contributors
  now += 60_000;
  await req('/api/admin/master-quota', {
    method: 'POST',
    headers: adminHeaders,
    body: {
      emailHash: hashEmailSha256('xyy4718@gmail.com'),
      planTier: 'Google AI Pro',
      observedAt: now,
      buckets: {
        'gemini-5h': { remainingFraction: 0.6, resetTime: reset5hIso },
        'gemini-weekly': { remainingFraction: 0.78, resetTime: resetWkIso },
      },
    },
  });
  const board3 = await (await req('/api/board?period=today')).json();
  assert.equal(board3.masterSubscriptionQuota.syncMode, 'reconciled');
  assert.equal(board3.masterSubscriptionQuota.gemini.fiveHourPct, 60);
  assert.equal(board3.masterSubscriptionQuota.contributorCount, 3);

  db.close();
});

test('cli-only passwordless auth: one-time CLI tickets, HttpOnly sessions, instant revocation, and CSRF-guarded admin cookie', async () => {
  const db = createSqliteAdapter(':memory:');
  const now = Date.UTC(2026, 10, 30, 18, 0, 0);
  const app = createApp({
    db,
    adminKey: 'cli-auth-admin-key',
    publicBaseUrl: 'https://private.example.com',
    nowFn: () => now,
  });
  const adminHeaders = { 'X-Admin-Key': 'cli-auth-admin-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://private.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  // Switch board to cli-only access mode
  const setRes = await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: { boardAccessMode: 'cli-only' },
  });
  assert.equal(setRes.status, 200);

  const mem = await (
    await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Bob', role: 'member' } })
  ).json();

  // 1. Anonymous requests to board/member/csv are strictly blocked (401, cli-only, no wildcard CORS)
  const anonBoard = await req('/api/board?period=today');
  assert.equal(anonBoard.status, 401);
  assert.equal(anonBoard.headers.get('access-control-allow-origin'), null);
  assert.equal((await anonBoard.json()).authMode, 'cli-only');
  assert.equal((await req(`/api/board/member/${mem.member.id}`)).status, 401);
  assert.equal((await req('/api/board/export.csv')).status, 401);

  // 2. CLI Bearer member token works directly for /api/board
  const cliBoardRes = await req('/api/board?period=today', { headers: { Authorization: `Bearer ${mem.token}` } });
  assert.equal(cliBoardRes.status, 200);
  const cliBoard = await cliBoardRes.json();
  assert.equal(cliBoard.viewer.authenticated, true);
  assert.equal(cliBoard.viewer.memberId, mem.member.id);
  assert.equal(cliBoard.viewer.isAdmin, false);

  // 3. Member mints one-time CLI login ticket & redeems via /auth/enter -> HttpOnly Secure cookie
  const ticketRes = await req('/api/auth/ticket', {
    method: 'POST',
    headers: { Authorization: `Bearer ${mem.token}` },
    body: { ttlSec: 60 },
  });
  assert.equal(ticketRes.status, 200);
  const ticketData = await ticketRes.json();
  assert.equal(ticketData.scope, 'member');
  assert.ok(ticketData.enterUrl.startsWith('https://private.example.com/auth/enter?t='));

  const enterPath = new URL(ticketData.enterUrl).pathname + new URL(ticketData.enterUrl).search;
  const enterRes = await req(enterPath);
  assert.equal(enterRes.status, 302);
  assert.equal(enterRes.headers.get('location'), '/');
  const setCookie = enterRes.headers.get('set-cookie') || '';
  assert.ok(setCookie.includes('agf_session='));
  assert.ok(setCookie.includes('HttpOnly'));
  assert.ok(setCookie.includes('Secure'));
  assert.ok(setCookie.includes('SameSite=Lax'));
  const memberCookie = setCookie.split(';')[0];

  // 4. Replaying the same one-time ticket immediately fails (401)
  const replayRes = await req(enterPath);
  assert.equal(replayRes.status, 401);

  // 5. Member cookie unlocks /api/board, identifies viewer, and CANNOT access /api/admin/overview
  const cookieBoard = await (await req('/api/board?period=today', { headers: { Cookie: memberCookie } })).json();
  assert.equal(cookieBoard.viewer.authenticated, true);
  assert.equal(cookieBoard.viewer.memberId, mem.member.id);
  assert.equal(cookieBoard.viewer.isAdmin, false);
  assert.equal((await req('/api/admin/overview', { headers: { Cookie: memberCookie } })).status, 401);

  // 6. Rotating member token IMMEDIATELY invalidates their active browser cookie
  const rotRes = await req(`/api/admin/members/${mem.member.id}/rotate`, { method: 'POST', headers: adminHeaders });
  assert.equal(rotRes.status, 200);
  assert.equal((await req('/api/board?period=today', { headers: { Cookie: memberCookie } })).status, 401);

  // 7. Admin mints ticket (even with stale revoked Bearer alongside valid X-Admin-Key!) -> passwordless admin cookie
  const admTicket = await (
    await req('/api/auth/ticket', {
      method: 'POST',
      headers: { ...adminHeaders, Authorization: `Bearer ${mem.token}` },
      body: {},
    })
  ).json();
  assert.equal(admTicket.scope, 'admin');
  const admEnterPath = new URL(admTicket.enterUrl).pathname + new URL(admTicket.enterUrl).search;
  const admEnterRes = await req(admEnterPath);
  assert.equal(admEnterRes.status, 302);
  const adminCookie = (admEnterRes.headers.get('set-cookie') || '').split(';')[0];

  // Passwordless admin GET works; cross-site mutation without CSRF header/Origin blocked (403); valid CSRF succeeds (200)
  const admOv = await req('/api/admin/overview', { headers: { Cookie: adminCookie } });
  assert.equal(admOv.status, 200);
  const csrfBlocked = await req('/api/admin/settings', {
    method: 'PATCH',
    headers: { Cookie: adminCookie },
    body: { boardTitle: 'Should Fail' },
  });
  assert.equal(csrfBlocked.status, 403);
  const csrfAllowed = await req('/api/admin/settings', {
    method: 'PATCH',
    headers: { Cookie: adminCookie, 'X-Requested-With': 'agy-family' },
    body: { boardTitle: 'Private Family Board' },
  });
  assert.equal(csrfAllowed.status, 200);

  // 8. Logout invalidates the admin session cookie immediately
  const logoutRes = await req('/api/auth/logout', { method: 'POST', headers: { Cookie: adminCookie } });
  assert.equal(logoutRes.status, 200);
  assert.ok((logoutRes.headers.get('set-cookie') || '').includes('Max-Age=0'));
  assert.equal((await req('/api/admin/overview', { headers: { Cookie: adminCookie } })).status, 401);

  db.close();
});

test('Board & member detail expose serverVersion and per-device clientKind/clientVersion', async () => {
  const db = createSqliteAdapter(':memory:');
  const app = createApp({ db, adminKey: 'ver-test-key' });
  const adminHeaders = { 'X-Admin-Key': 'ver-test-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://ver.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  const m = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Alice', role: 'member' },
    })
  ).json();

  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${m.token}` },
    body: {
      deviceId: 'dev_ext_01',
      client: { kind: 'extension', version: '0.6.4', platform: 'Windows' },
      buckets: [],
    },
  });

  const board = await (await req('/api/board?period=today')).json();
  assert.ok(board.serverVersion);
  assert.equal(board.members.length, 1);
  assert.equal(board.members[0].lastClientKind, 'extension');
  assert.equal(board.members[0].lastClientVersion, '0.6.4');

  const detail = await (await req(`/api/board/member/${encodeURIComponent(m.member.id)}?period=today`)).json();
  assert.equal(detail.serverVersion, board.serverVersion);
  assert.equal(detail.devices.length, 1);
  assert.equal(detail.devices[0].clientKind, 'extension');
  assert.equal(detail.devices[0].clientVersion, '0.6.4');

  const html = await (await req('/')).text();
  assert.ok(html.includes('boardVersionBadge'));
  assert.ok(html.includes('githubNavBtn'));
  assert.ok(html.includes('https://github.com/xy-tuoren/agy-family'));
  assert.ok(html.includes('copyUpgradeCmdBtn'));
  assert.ok(html.includes('renderClientVersionTag'));
  assert.ok(html.includes('detail-kv-grid'));
  assert.ok(html.includes('detail-audit-box'));
  assert.ok(html.includes('agy-family sync --refresh-quota'));
  assert.ok(html.includes('togglePricingEditorBtn'));
  assert.ok(html.includes('syncPricingBtn'));
  assert.ok(html.includes('data-tab="notify"'));
  assert.ok(html.includes('id="pane-notify"'));
  assert.ok(html.includes('id="saveNotifyBtn"'));
  assert.ok(html.includes('fmtResetTimeShort'));
  assert.ok(html.includes('fiveHourResetAt'));
  assert.equal(html.includes('saveMasterQuotaBtn'), false);
  assert.equal(html.includes('mqTierInput'), false);
  assert.equal(html.includes('agy-family master bind'), false);
  assert.equal(html.includes('setResetDay'), false);
  assert.equal(html.includes('setPlanCost'), false);
  assert.equal(html.includes('setPlanCurrency'), false);
  db.close();
});

test('subscription quota mode: pinned + auto-inherit 100% split, per-pool weekly limits, and automatic reset preserving history', async () => {
  const db = createSqliteAdapter(':memory:');
  let clock = Date.UTC(2026, 11, 2, 10, 0, 0);
  const weeklyResetAt = clock + 5 * 24 * 3_600_000;
  const app = createApp({
    db,
    adminKey: 'sub-admin-key',
    publicBaseUrl: 'https://sub.example.com',
    nowFn: () => clock,
  });
  const adminHeaders = { 'X-Admin-Key': 'sub-admin-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://sub.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  // 1. Alice pinned 40%; Bob & Carol unset -> auto-inherit remaining 60% as 30% each (total 100%)
  const alice = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Alice', role: 'manager', quotaPct: 40 },
    })
  ).json();
  const bob = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Bob', role: 'member' },
    })
  ).json();
  const carol = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Carol', role: 'member' },
    })
  ).json();

  const curHour = Math.floor(clock / 3_600_000) * 3_600_000;
  // Alice: $40 Gemini + master quota report (Gemini weekly 52.5% remaining -> 47.5% consumed; 3P weekly 60% -> 40% consumed)
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alice.token}` },
    body: {
      usageThroughAt: clock, syncedAt: clock, lookbackDays: 31,
      odometer: { dbFiles: 1, allTimeSteps: 20, allTimeTokens: 15_000_000 },
      deviceId: 'dev_alice',
      buckets: [
        {
          hourMs: curHour,
          source: 'desktop',
          model: 'Gemini 4 Neon', // $3 / 1M input
          inputTokens: 13_333_333, // ~$40
          outputTokens: 0,
          cacheReadTokens: 0,
          steps: 20,
        },
      ],
      subscriptionQuota: {
        planTier: 'Google AI Pro',
        observedAt: clock,
        buckets: {
          'gemini-5h': { remainingFraction: 0.9, resetTime: new Date(clock + 3 * 3_600_000).toISOString() },
          'gemini-weekly': { remainingFraction: 0.525, resetTime: new Date(weeklyResetAt).toISOString() },
          '3p-5h': { remainingFraction: 0.8, resetTime: new Date(clock + 3 * 3_600_000).toISOString() },
          '3p-weekly': { remainingFraction: 0.6, resetTime: new Date(weeklyResetAt).toISOString() },
        },
      },
    },
  });
  // Bob: $10 Gemini (20% of Gemini group usage -> 9.5% of total pool vs 30% limit -> 31.7% ok)
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: {
      usageThroughAt: clock, syncedAt: clock, lookbackDays: 31,
      odometer: { dbFiles: 1, allTimeSteps: 20, allTimeTokens: 15_000_000 },
      deviceId: 'dev_bob',
      buckets: [
        {
          hourMs: curHour,
          source: 'cli',
          model: 'Gemini 4 Neon',
          inputTokens: 3_333_333, // ~$10
          outputTokens: 0,
          cacheReadTokens: 0,
          steps: 5,
        },
      ],
    },
  });
  // Carol: $20 Claude Opus 5.5 (100% of 3P pool -> 40% of 3P weekly pool vs 30% limit -> 133.3% over!)
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${carol.token}` },
    body: {
      usageThroughAt: clock, syncedAt: clock, lookbackDays: 31,
      odometer: { dbFiles: 1, allTimeSteps: 20, allTimeTokens: 15_000_000 },
      deviceId: 'dev_carol',
      buckets: [
        {
          hourMs: curHour,
          source: 'desktop',
          model: 'Claude Opus 5.5', // $4 / 1M input
          inputTokens: 5_000_000, // $20
          outputTokens: 0,
          cacheReadTokens: 0,
          steps: 10,
        },
      ],
    },
  });

  const board = await (await req('/api/board?period=today')).json();
  assert.equal(board.summary.quotaMode, 'subscription');
  assert.equal(board.summary.poolUsedPct, 47.5);
  assert.equal(board.summary.quotaResetAt, weeklyResetAt);

  const aRow = board.members.find((m) => m.name === 'Alice');
  const bRow = board.members.find((m) => m.name === 'Bob');
  const cRow = board.members.find((m) => m.name === 'Carol');
  assert.equal(aRow.quotaPct, 40);
  assert.equal(aRow.isAutoQuota, false);
  assert.equal(bRow.quotaPct, 30);
  assert.equal(bRow.isAutoQuota, true);
  assert.equal(cRow.quotaPct, 30);
  assert.equal(cRow.isAutoQuota, true);

  // Alice burned 80% of 47.5% = 38.0% of Gemini weekly pool -> 38/40 = 95% of her limit -> warn
  assert.equal(aRow.limitingQuotaPool, 'gemini');
  assert.equal(aRow.poolUsedPct, 38);
  assert.equal(aRow.quotaUsedPct, 95);
  assert.equal(aRow.quotaStatus, 'warn');

  // Bob burned 20% of 47.5% = 9.5% of Gemini weekly pool -> 9.5/30 = 31.7% -> ok
  assert.equal(bRow.poolUsedPct, 9.5);
  assert.equal(bRow.quotaUsedPct, 31.7);
  assert.equal(bRow.quotaStatus, 'ok');

  // Carol burned 100% of 40% = 40% of 3P weekly pool -> 40/30 = 133.3% -> over
  assert.equal(cRow.limitingQuotaPool, 'thirdParty');
  assert.equal(cRow.poolUsedPct, 40);
  assert.equal(cRow.quotaUsedPct, 133.3);
  assert.equal(cRow.quotaStatus, 'over');

  // Detail endpoint exposes per-pool breakdown
  const detail = await (await req(`/api/board/member/${carol.member.id}?period=today`)).json();
  assert.equal(detail.quota.quotaMode, 'subscription');
  assert.equal(detail.quota.subscription.thirdParty.quotaUsedPct, 133.3);
  assert.equal(detail.quota.subscription.gemini.quotaUsedPct, 0);

  // 2. Advance clock past weeklyResetAt -> quota auto-resets to 100% -> all member limits reset to 0% ('ok'),
  //    while historical 7d usage records remain completely intact!
  clock = weeklyResetAt + 60_000;
  const boardAfterReset = await (await req('/api/board?period=7d')).json();
  assert.equal(boardAfterReset.summary.quotaMode, 'subscription');
  assert.equal(boardAfterReset.summary.poolUsedPct, 0);
  assert.equal(boardAfterReset.summary.overQuotaCount, 0);
  assert.equal(boardAfterReset.summary.warnQuotaCount, 0);
  assert.ok(boardAfterReset.summary.totalUsd >= 69, 'historical 7d usage must stay recorded after quota reset');
  for (const m of boardAfterReset.members) {
    assert.equal(m.quotaUsedPct, 0);
    assert.equal(m.poolUsedPct, 0);
    assert.equal(m.quotaStatus, 'ok');
    assert.ok(m.usedUsd > 0 && m.steps > 0, `member ${m.name} historical usage must be preserved`);
  }

  db.close();
});

test('Node HTTP server boots cleanly and serves /health and /api/board', async () => {
  const inst = await startNodeServer({ port: 0, host: '127.0.0.1', dbPath: ':memory:', adminKey: 'k123' });
  try {
    const res = await fetch(`http://127.0.0.1:${inst.port}/health`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.runtime, 'node-sqlite');
  } finally {
    await inst.close();
  }
});

test('dashboard UI renders valid inline script, defined CSS tokens, and no unnecessary ellipsis truncation', () => {
  const html = renderDashboardHtml({ boardTitle: 'Test Family' });
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'dashboard HTML should contain an inline script block');
  assert.doesNotThrow(() => new Function(scriptMatch[1]), 'inline dashboard script must parse cleanly');
  assert.doesNotMatch(html, /text-overflow\s*:\s*ellipsis/i, 'dashboard UI should avoid unnecessary ellipsis clipping');
  assert.match(html, /--primary-soft:/, 'light/dark theme tokens must define --primary-soft');
  assert.match(html, /--danger-soft:/, 'light/dark theme tokens must define --danger-soft');
  assert.match(html, /\.row-2\s*\{[^}]*align-items:\s*start/, '.row-2 form grids should top-align labels');
  assert.match(scriptMatch[1], /cache:\s*'no-store'/, 'board polling should disable browser cache');
  assert.match(scriptMatch[1], /boardInFlight/, 'silent auto-refresh must guard against overlapping in-flight fetches');
  assert.doesNotMatch(scriptMatch[1], /autoRefreshTimer\s*=\s*setInterval/, 'auto-refresh must use chained setTimeout rather than overlapping setInterval');
  assert.match(html, /class="settings-modal is-locked"/, 'admin modal must default to locked state with sidebar hidden');
  assert.match(html, /\.settings-modal\.is-locked\s+\.settings-sidebar\s*\{\s*display:\s*none;/, 'locked admin modal must hide the left sidebar');
  const descFnMatch = scriptMatch[1].match(/function describeIntegrityEvent[\s\S]*?\n\}/);
  assert.ok(descFnMatch, 'dashboard script must define describeIntegrityEvent');
  const describeEv = new Function('lang', `${descFnMatch[0]}; return describeIntegrityEvent;`)('zh');
  const legacyRb = describeEv({
    kind: 'bucket.rollback',
    summary: 'lkj 上报数据低于服务端高水位（如 Gemini 4 Hydrogen $3.38 -> $2.57，共 1 桶），已强制锁定原高水位未回退',
  });
  assert.doesNotMatch(legacyRb.summary, /高水位|桶/, 'legacy rollback text must be rewritten without jargon');
  assert.match(legacyRb.summary, /\$3\.38 -> \$2\.57/, 'rewritten rollback text must keep exact values');
  const legacyOdo = describeEv({
    kind: 'odometer.shrink',
    summary: 'lkj 本机对话统计异常回退（DB 数 73 -> 73，历史轮次 19031 -> 19027），疑似清理或删改本地数据库',
  });
  assert.doesNotMatch(legacyOdo.summary, /DB\s*数/, 'legacy odometer text must be rewritten without DB jargon');
  assert.match(html, /\.d7-summary\s*\{/, 'member detail 7d trend should include compact summary KPI strip');
  assert.match(html, /\.d7-avg-line\s*\{/, 'member detail 7d trend should include average reference line');
  assert.match(html, /\.d7-readout\s*\{/, 'member detail 7d trend should include interactive day readout bar');
  assert.match(scriptMatch[1], /pinnedD7ByMember/, 'member detail 7d trend should preserve clicked day selection across refreshes');
  assert.match(html, /\.member-dev-row\s*\{/, 'member left cell should render device/version/IP on a dedicated 3rd row');
  assert.match(html, /\.dev-tag-chip\s*\{/, 'member left cell should render short device fingerprint chip');
  assert.match(html, /\.dev-cnt-chip\s*\{/, 'member left cell should render registered device count chip');
  assert.match(scriptMatch[1], /member-name-row[\s\S]{0,220}clientVerTag/, 'client version badge should appear on row 1 alongside member name');
  assert.match(html, /\.acct-check-ico\s*\{/, 'verified family email should render inline green check icon beside email');
  assert.doesNotMatch(scriptMatch[1], /<span class="meta-sep">·<\/span>/, 'member rows should avoid dangling dot separators across wraps');
});

test('quota sync hardening: stale/partial upsert guard, fresh equal-% confirmation clears stale, 5h & cross-member alerts, ghost-drop detection, anti-tamper dedup, and webhook response verification', async () => {
  const { dispatchWebhook, sendDedupedAlert } = await import('../packages/server-core/src/webhooks.mjs');
  const { hashEmailSha256 } = await import('../packages/core/src/index.mjs');

  // 1. Webhook platform HTTP-200 JSON error detection (Feishu, DingTalk, WeCom, Telegram)
  const feishuErr = await dispatchWebhook({
    url: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
    title: 'T',
    message: 'M',
    fetchFn: async () => new Response(JSON.stringify({ code: 19024, msg: 'Key Words Not Found' }), { status: 200 }),
  });
  assert.equal(feishuErr.sent, false);
  assert.match(feishuErr.error, /19024/);

  const dingErr = await dispatchWebhook({
    url: 'https://oapi.dingtalk.com/robot/send?access_token=abc',
    title: 'T',
    message: 'M',
    fetchFn: async () => new Response(JSON.stringify({ errcode: 310000, errmsg: 'keywords not in content' }), { status: 200 }),
  });
  assert.equal(dingErr.sent, false);
  assert.match(dingErr.error, /310000/);

  const wecomErr = await dispatchWebhook({
    url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc',
    title: 'T',
    message: 'M',
    fetchFn: async () => new Response(JSON.stringify({ errcode: 93000, errmsg: 'invalid webhook url' }), { status: 200 }),
  });
  assert.equal(wecomErr.sent, false);
  assert.match(wecomErr.error, /93000/);

  const tgErr = await dispatchWebhook({
    url: 'https://api.telegram.org/bot123/sendMessage',
    title: 'T',
    message: 'M',
    fetchFn: async () => new Response(JSON.stringify({ ok: false, error_code: 400, description: 'chat not found' }), { status: 200 }),
  });
  assert.equal(tgErr.sent, false);
  assert.match(tgErr.error, /chat not found/);

  // 2. End-to-end server hardening tests
  const db = createSqliteAdapter(':memory:');
  const webhooks = [];
  let failWebhook = true;
  const mockFetch = async (url, opts) => {
    const parsed = JSON.parse(opts.body);
    if (failWebhook) {
      return new Response(JSON.stringify({ code: 19024, msg: 'temporary failure' }), { status: 200 });
    }
    webhooks.push({ url, body: parsed });
    return new Response(JSON.stringify({ code: 0, msg: 'ok' }), { status: 200 });
  };

  let now = Date.UTC(2026, 11, 2, 10, 0, 0);
  const app = createApp({
    db,
    adminKey: 'hardening-admin-key',
    publicBaseUrl: 'https://hardening.example.com',
    fetchFn: mockFetch,
    nowFn: () => now,
  });
  const adminHeaders = { 'X-Admin-Key': 'hardening-admin-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://hardening.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: {
      boardTitle: 'Hardening Group',
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/hardening',
    },
  });

  // 2a. sendDedupedAlert does NOT burn alert_log on failed webhook, then succeeds & dedupes on retry
  const failedAlert = await sendDedupedAlert({
    db,
    alertKey: 'retry:test:1',
    kind: 'test.retry',
    title: 'Retry Test',
    message: 'First attempt fails',
    settings: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/hardening', webhookType: 'feishu' },
    now,
    fetchFn: mockFetch,
  });
  assert.equal(failedAlert.sent, false);
  assert.equal(failedAlert.logged, false);

  failWebhook = false;
  const recoveredAlert = await sendDedupedAlert({
    db,
    alertKey: 'retry:test:1',
    kind: 'test.retry',
    title: 'Retry Test',
    message: 'Second attempt succeeds',
    settings: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/hardening', webhookType: 'feishu' },
    now,
    fetchFn: mockFetch,
  });
  assert.equal(recoveredAlert.sent, true);
  assert.equal(recoveredAlert.logged, true);
  assert.equal(webhooks.length, 1);

  const dedupedAlert = await sendDedupedAlert({
    db,
    alertKey: 'retry:test:1',
    kind: 'test.retry',
    title: 'Retry Test',
    message: 'Third attempt is deduped',
    settings: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/hardening', webhookType: 'feishu' },
    now,
    fetchFn: mockFetch,
  });
  assert.equal(dedupedAlert.deduped, true);
  assert.equal(webhooks.length, 1);
  webhooks.length = 0;

  // Create Manager + Verified Member Alice + Verified Member Bob
  const mgr = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Master', role: 'manager', email: 'master@gmail.com', quotaPct: 40 },
    })
  ).json();
  const alice = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Alice', role: 'member', email: 'alice@gmail.com', quotaPct: 30 },
    })
  ).json();
  const bob = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Bob', role: 'member', email: 'bob@gmail.com', quotaPct: 30 },
    })
  ).json();

  const mgrHash = hashEmailSha256('master@gmail.com');
  const aliceHash = hashEmailSha256('alice@gmail.com');
  const bobHash = hashEmailSha256('bob@gmail.com');
  const reset5h = now + 4 * 3_600_000;
  const resetWk = now + 5 * 86_400_000;

  // 2b. Master uploads full quota; stale older snapshot MUST NOT overwrite; partial snapshot preserves omitted 3P pool
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${mgr.token}` },
    body: {
      deviceId: 'mgr_dev',
      account: { emailHash: mgrHash, source: 'cli-token' },
      buckets: [],
      subscriptionQuota: {
        emailHash: mgrHash,
        planTier: 'Google AI Pro',
        observedAt: now + 365 * 86_400_000, // future clock skew must be clamped to <= now + 5m
        buckets: {
          'gemini-5h': { remainingFraction: 0.7, resetTime: new Date(reset5h).toISOString() },
          'gemini-weekly': { remainingFraction: 0.95, resetTime: new Date(resetWk).toISOString() },
          '3p-5h': { remainingFraction: 0.9, resetTime: new Date(reset5h).toISOString() },
          '3p-weekly': { remainingFraction: 0.8, resetTime: new Date(resetWk).toISOString() },
        },
      },
    },
  });
  let board = await (await req('/api/board?period=today')).json();
  assert.ok(board.masterSubscriptionQuota.observedAt <= now + 5 * 60_000, 'future observedAt must be clamped');
  assert.equal(board.masterSubscriptionQuota.gemini.weeklyPct, 95);
  assert.equal(board.masterSubscriptionQuota.thirdParty.weeklyPct, 80);

  // Stale older snapshot (observedAt = now - 60m) must be ignored by WHERE guard
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${mgr.token}` },
    body: {
      deviceId: 'mgr_dev',
      account: { emailHash: mgrHash, source: 'cli-token' },
      buckets: [],
      subscriptionQuota: {
        emailHash: mgrHash,
        planTier: 'Google AI Pro',
        observedAt: now - 60 * 60_000,
        buckets: {
          'gemini-5h': { remainingFraction: 1 },
          'gemini-weekly': { remainingFraction: 1 },
        },
      },
    },
  });
  board = await (await req('/api/board?period=today')).json();
  assert.equal(board.masterSubscriptionQuota.gemini.weeklyPct, 95);

  // Partial newer update (only gemini pools, no 3P) preserves existing 3P pool via COALESCE
  now += 10 * 60_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${mgr.token}` },
    body: {
      deviceId: 'mgr_dev',
      account: { emailHash: mgrHash, source: 'cli-token' },
      buckets: [],
      subscriptionQuota: {
        emailHash: mgrHash,
        planTier: 'Google AI Pro',
        observedAt: now,
        buckets: {
          'gemini-5h': { remainingFraction: 0.65, resetTime: new Date(reset5h).toISOString() },
          'gemini-weekly': { remainingFraction: 0.92, resetTime: new Date(resetWk).toISOString() },
        },
      },
    },
  });
  board = await (await req('/api/board?period=today')).json();
  assert.equal(board.masterSubscriptionQuota.gemini.fiveHourPct, 65);
  assert.equal(board.masterSubscriptionQuota.gemini.weeklyPct, 92);
  assert.equal(board.masterSubscriptionQuota.thirdParty.weeklyPct, 80, 'omitted 3P pool must be preserved');

  // 2c. Master goes idle for >2h (becomes stale), then Alice confirms exact same 65%/92% -> clears stale!
  now += 130 * 60_000;
  board = await (await req('/api/board?period=today')).json();
  assert.equal(board.masterSubscriptionQuota.stale, true);

  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alice.token}` },
    body: {
      deviceId: 'alice_dev',
      account: { emailHash: aliceHash, source: 'cli-token' },
      buckets: [],
      subscriptionQuota: {
        emailHash: aliceHash,
        planTier: 'Google AI Pro',
        observedAt: now,
        buckets: {
          'gemini-5h': { remainingFraction: 0.65, resetTime: new Date(reset5h).toISOString() },
          'gemini-weekly': { remainingFraction: 0.92, resetTime: new Date(resetWk).toISOString() },
          '3p-5h': { remainingFraction: 0.9, resetTime: new Date(reset5h).toISOString() },
          '3p-weekly': { remainingFraction: 0.8, resetTime: new Date(resetWk).toISOString() },
        },
      },
    },
  });
  board = await (await req('/api/board?period=today')).json();
  assert.equal(board.masterSubscriptionQuota.stale, false, 'fresh equal-% confirmation from verified member must clear stale');
  assert.equal(board.masterSubscriptionQuota.observedAt, now);

  // 2d. Ghost consumption detection: Gemini weekly drops 92% -> 80% (-12%) in same cycle with ZERO usage_buckets reported!
  now += 15 * 60_000;
  webhooks.length = 0;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${mgr.token}` },
    body: {
      deviceId: 'mgr_dev',
      account: { emailHash: mgrHash, source: 'cli-token' },
      buckets: [],
      subscriptionQuota: {
        emailHash: mgrHash,
        planTier: 'Google AI Pro',
        observedAt: now,
        buckets: {
          'gemini-5h': { remainingFraction: 0, resetTime: new Date(reset5h).toISOString() },
          'gemini-weekly': { remainingFraction: 0.8, resetTime: new Date(resetWk).toISOString() },
        },
      },
    },
  });
  const ovAfterGhost = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.ok(
    ovAfterGhost.integrityEvents.some((e) => e.kind === 'quota.unattributed'),
    'expected quota.unattributed integrity event when weekly drops >=10% with zero usage buckets',
  );
  // Both ghost-drop alert AND Gemini 5h rate-limit alert (0%) should have fired!
  assert.ok(
    webhooks.some((w) => w.body.content.text.includes('家庭额度待核对')),
    'expected unattributed quota drop webhook',
  );
  assert.ok(
    webhooks.some((w) => w.body.content.text.includes('Gemini 5h 额度已触发限速')),
    'expected 5h rate-limit webhook when gemini-5h hits 0%',
  );

  // 2e. Cross-member subscription quota alert:
  // While 3p-weekly is at 80% (20% used, <30% share), Alice logs 60% of 3P usage (20%/30% = 66.7% ok even before Bob syncs!)
  // and Bob logs 40% (12%/30% ok, 8%/30% ok). Neither triggers an alert yet.
  // Then Master syncs 3p-weekly dropping to 40% (60% used) ->
  // idle members Alice (36%/30% = 120% -> over) and Bob (24%/30% = 80% -> warn) MUST be alerted immediately!
  now += 5 * 60_000;
  webhooks.length = 0;
  const hourMs = Math.floor(now / 3_600_000) * 3_600_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alice.token}` },
    body: {
      deviceId: 'alice_dev',
      account: { emailHash: aliceHash, source: 'cli-token' },
      buckets: [
        {
          hourMs,
          source: 'cli',
          model: 'Claude Opus 5.5',
          inputTokens: 60_000,
          outputTokens: 12_000,
          cacheReadTokens: 0,
          thinkingTokens: 100_000,
          steps: 20,
        },
      ],
      odometer: { dbFiles: 10, allTimeSteps: 100, allTimeTokens: 2_000_000 },
    },
  });
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: {
      deviceId: 'bob_dev',
      account: { emailHash: bobHash, source: 'cli-token' },
      buckets: [
        {
          hourMs,
          source: 'cli',
          model: 'Claude Opus 5.5',
          inputTokens: 40_000,
          outputTokens: 8_000,
          cacheReadTokens: 0,
          thinkingTokens: 0,
          steps: 10,
        },
      ],
    },
  });
  assert.equal(webhooks.length, 0, 'neither Alice nor Bob should alert while 3P pool is only 20% used');

  // Master syncs 3p-weekly remaining 40% (60% total pool used -> Alice 36%/30% over, Bob 24%/30% warn)
  now += 2 * 60_000;
  webhooks.length = 0;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${mgr.token}` },
    body: {
      deviceId: 'mgr_dev',
      account: { emailHash: mgrHash, source: 'cli-token' },
      buckets: [],
      subscriptionQuota: {
        emailHash: mgrHash,
        planTier: 'Google AI Pro',
        observedAt: now,
        buckets: {
          '3p-5h': { remainingFraction: 0.2, resetTime: new Date(reset5h).toISOString() },
          '3p-weekly': { remainingFraction: 0.4, resetTime: new Date(resetWk).toISOString() },
        },
      },
    },
  });
  // Under Option A, reported usage keeps provisional estimates visible on the board without spamming a
  // coverage-lag webhook, while still holding back subscription over/warn push alerts until devices catch up.
  const provBoard = await (await req('/api/board?period=today')).json();
  const provAlice = provBoard.members.find((m) => m.id === alice.member.id);
  assert.equal(provAlice.quotaProvisional, true);
  assert.equal(provAlice.poolUsedPct, 36);
  assert.equal(provAlice.quotaStatus, 'over');
  assert.ok(!webhooks.some((w) => w.body.content.text.includes('家庭额度待核对')));
  assert.ok(!webhooks.some((w) => /配额比例(超出|预警)/.test(w.body.content.text)));
  webhooks.length = 0;
  // Legacy heartbeats above carry no complete scan. The last device to catch up triggers re-evaluation for everyone.
  for (const [who, hash, deviceId] of [[mgr, mgrHash, 'mgr_dev'], [alice, aliceHash, 'alice_dev'], [bob, bobHash, 'bob_dev']]) {
    await req('/api/sync', { method: 'POST', headers: { Authorization: `Bearer ${who.token}` }, body: {
      deviceId, account: { emailHash: hash }, syncedAt: now, usageThroughAt: now, lookbackDays: 31,
      odometer: { dbFiles: 10, allTimeSteps: 100, allTimeTokens: 2_000_000 }, buckets: [],
    } });
  }
  assert.ok(
    webhooks.some((w) => w.body.content.text.includes('Alice') && w.body.content.text.includes('配额比例超出')),
    'master quota update should immediately alert idle member Alice whose weekly share is exceeded',
  );
  assert.ok(
    webhooks.some((w) => w.body.content.text.includes('Bob') && w.body.content.text.includes('配额比例预警')),
    'master quota update should immediately alert idle member Bob whose weekly share entered warn',
  );
  // Note: because Alice/Bob reported usage buckets in the window, NO second quota.unattributed alert should fire!
  assert.ok(
    !webhooks.some((w) => w.body.content.text.includes('未归因')),
    'attributed drop must NOT fire quota.unattributed alert',
  );

  // 2f. Anti-tamper dedup: thinkingTokens-only rollback caught + deduped within 30m; odometer.shrink fires once, not on recovery growth
  now += 60_000;
  const rb1 = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}` },
      body: {
        deviceId: 'alice_dev',
        account: { emailHash: aliceHash, source: 'cli-token' },
        buckets: [
          {
            hourMs,
            source: 'cli',
            model: 'Claude Opus 5.5',
            inputTokens: 60_000,
            outputTokens: 12_000,
            cacheReadTokens: 0,
            thinkingTokens: 50_000, // dropped from 100_000 while all other fields unchanged!
            steps: 20,
          },
        ],
        odometer: { dbFiles: 2, allTimeSteps: 10, allTimeTokens: 100_000 }, // DB wipe!
      },
    })
  ).json();
  assert.equal(rb1.integrityBlocked, 1);

  // Repeat sync 2m later with normal growth (below old max) and same lower thinkingTokens:
  // rollback still blocked, but NO duplicate integrity_events flooded for either rollback or odometer.shrink!
  now += 2 * 60_000;
  const rb2 = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}` },
      body: {
        deviceId: 'alice_dev',
        account: { emailHash: aliceHash, source: 'cli-token' },
        buckets: [
          {
            hourMs,
            source: 'cli',
            model: 'Claude Opus 5.5',
            inputTokens: 60_000,
            outputTokens: 12_000,
            cacheReadTokens: 0,
            thinkingTokens: 50_000,
            steps: 20,
          },
        ],
        odometer: { dbFiles: 3, allTimeSteps: 15, allTimeTokens: 150_000 }, // growing back -> not another wipe
      },
    })
  ).json();
  assert.equal(rb2.integrityBlocked, 1);

  const ovTamper = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  const aliceRollbacks = ovTamper.integrityEvents.filter((e) => e.member_id === alice.member.id && e.kind === 'bucket.rollback');
  const aliceShrinks = ovTamper.integrityEvents.filter((e) => e.member_id === alice.member.id && e.kind === 'odometer.shrink');
  assert.equal(aliceRollbacks.length, 1, 'repeated rollback within 30m should be deduplicated in integrity_events');
  assert.equal(aliceShrinks.length, 1, 'normal odometer growth after a wipe must not flood odometer.shrink');
  assert.match(aliceRollbacks[0].summary, /时段的.*用量记录变小了/, 'rollback summary should explain hour & model in plain language');
  assert.match(aliceRollbacks[0].summary, /可能原因：/, 'rollback summary should state likely cause');
  assert.match(aliceShrinks[0].summary, /可能原因：/, 'odometer shrink summary should state likely cause');

  // 2g. Device limit counts member_devices (even with zero buckets & zero odometer) and sends webhook alert
  const carol = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Carol', role: 'member' },
    })
  ).json();
  webhooks.length = 0;
  for (let i = 1; i <= 8; i++) {
    const r = await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${carol.token}` },
      body: { deviceId: `carol_empty_dev_${i}`, buckets: [] },
    });
    assert.equal(r.status, 200);
  }
  const dev9 = await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${carol.token}` },
    body: { deviceId: 'carol_empty_dev_9', buckets: [] },
  });
  assert.equal(dev9.status, 429);
  assert.ok(
    webhooks.some((w) => w.body.content.text.includes('Carol') && w.body.content.text.includes('设备数超出上限')),
    '9th device attempt should trigger device limit webhook alert',
  );

  db.close();
});

test('credits reconciliation includes the latest snapshot hour and excludes the following hour', async (t) => {
  const { ensureSchema, DEFAULT_SETTINGS } = await import('../packages/server-core/src/schema.mjs');
  const { computeCreditsReconciliation } = await import('../packages/server-core/src/stats.mjs');
  const db = createSqliteAdapter(':memory:');
  t.after(() => db.close());
  await ensureSchema(db);
  const hour = Date.UTC(2026, 10, 30, 9);
  const minute = 60_000;
  await db.run('INSERT INTO credit_snapshots (id, balance, recorded_at) VALUES (?, ?, ?), (?, ?, ?)',
    ['first', 1000, hour + 15 * minute, 'last', 900, hour + 90 * minute]);
  const add = (offset) => db.run(`INSERT INTO usage_buckets (member_id, device_id, bucket_hour_ms, source, model, input_tokens, steps, updated_at)
      VALUES ('m', 'd', ?, 'cli', 'Claude Sonnet 4.6', 1000000, 5, ?)`, [hour + offset * minute, hour]);
  const reconcile = () => computeCreditsReconciliation(db, [], DEFAULT_SETTINGS);
  await add(120); // 11:00 belongs to the next window.
  const outside = await reconcile();
  assert.equal(outside.reportedSteps, 0);
  assert.equal(outside.unattributedWarning, true);
  await add(60); // The 10:30 snapshot includes the 10:00 bucket.
  const inside = await reconcile();
  assert.equal(inside.reportedSteps, 5);
  assert.equal(inside.unattributedWarning, false);
});

test('anti-tamper noise suppression: minor bucket/odometer drift preserves MAX silently while severe wipes alert and dedup per hour for 24h', async (t) => {
  const db = createSqliteAdapter(':memory:');
  t.after(() => db.close());
  let now = Date.UTC(2026, 11, 3, 10, 0, 0);
  const webhooks = [];
  const fetchFn = async (url, init) => {
    webhooks.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ StatusCode: 0 }), { status: 200 });
  };
  const handler = createApp({
    db,
    adminKey: 'noise-admin-secret',
    publicBaseUrl: 'https://board.local',
    nowFn: () => now,
    fetchFn,
  });
  const req = (path, { method = 'GET', headers = {}, body = null } = {}) =>
    handler(
      new Request(`https://board.local${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  const adminHeaders = { 'X-Admin-Key': 'noise-admin-secret' };

  await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/test-noise', webhookFormat: 'feishu' },
  });
  const member = await (
    await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'NormalUser' } })
  ).json();

  const h1 = Date.UTC(2026, 11, 2, 10, 0, 0);
  const h2 = Date.UTC(2026, 11, 3, 8, 0, 0);

  // 1. Baseline sync: h1 = $3.38 (73 steps), h2 = $6.00 (80 steps), odometer = 73 DBs / 19031 steps / 3.2B tokens
  const s1 = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${member.token}` },
      body: {
        deviceId: 'win_dev_1',
        odometer: { dbFiles: 73, allTimeSteps: 19_031, allTimeTokens: 3_200_000_000 },
        buckets: [
          { hourMs: h1, source: 'desktop', model: 'Gemini 4 Hydrogen', inputTokens: 846_122, outputTokens: 51_943, cacheReadTokens: 22_900_372, steps: 73 },
          { hourMs: h2, source: 'desktop', model: 'Gemini 4 Hydrogen', inputTokens: 2_000_000, outputTokens: 200_000, cacheReadTokens: 20_000_000, steps: 80 },
        ],
      },
    })
  ).json();
  assert.equal(s1.integrityBlocked, 0);

  // 2. Mild single-bucket drift ($3.38 -> $2.57, -24%) + tiny 4-step cache-heavy odometer dip (DBs unchanged 73 -> 73)
  now += 20 * 60_000;
  webhooks.length = 0;
  const s2 = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${member.token}` },
      body: {
        deviceId: 'win_dev_1',
        odometer: { dbFiles: 73, allTimeSteps: 19_027, allTimeTokens: 3_199_200_000 },
        buckets: [
          { hourMs: h1, source: 'desktop', model: 'Gemini 4 Hydrogen', inputTokens: 640_000, outputTokens: 40_000, cacheReadTokens: 17_400_000, steps: 58 },
        ],
      },
    })
  ).json();
  assert.equal(s2.integrityBlocked, 1, 'server still blocks rollback via MAX()');
  const ovMild = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.equal(ovMild.integrityEvents.length, 0, 'mild compaction/retry drift must NOT create noisy risk events');
  assert.equal(webhooks.length, 0, 'mild drift must NOT fire webhook alerts');

  // Verify high-water mark $3.38 + $6.00 = $9.38 was still preserved
  const boardAfterMild = await (await req('/api/board?period=7d')).json();
  const normRow = boardAfterMild.members.find((m) => m.name === 'NormalUser');
  assert.ok(normRow.usedUsd > 9.3, `high-water mark must stay locked (got ${normRow.usedUsd})`);
  assert.equal(normRow.integrityFlags7d, 0);

  // 3. Severe single-hour wipe ($6.00 -> $0.90, -85% / -$5.10) MUST log 1 rollback alert
  now += 40 * 60_000;
  webhooks.length = 0;
  const s3 = await (
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${member.token}` },
      body: {
        deviceId: 'win_dev_1',
        odometer: { dbFiles: 73, allTimeSteps: 19_031, allTimeTokens: 3_200_000_000 },
        buckets: [
          { hourMs: h2, source: 'desktop', model: 'Gemini 4 Hydrogen', inputTokens: 300_000, outputTokens: 30_000, cacheReadTokens: 3_000_000, steps: 10 },
        ],
      },
    })
  ).json();
  assert.equal(s3.integrityBlocked, 1);

  // Repeat the same hour wipe 45m later (past old 30m cooldown, within new 24h per-hour dedup) -> NO duplicate row
  now += 45 * 60_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${member.token}` },
    body: {
      deviceId: 'win_dev_1',
      odometer: { dbFiles: 73, allTimeSteps: 19_031, allTimeTokens: 3_200_000_000 },
      buckets: [
        { hourMs: h2, source: 'desktop', model: 'Gemini 4 Hydrogen', inputTokens: 250_000, outputTokens: 25_000, cacheReadTokens: 2_500_000, steps: 8 },
      ],
    },
  });
  const ovSevere = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  const rbEvents = ovSevere.integrityEvents.filter((e) => e.kind === 'bucket.rollback');
  assert.equal(rbEvents.length, 1, 'same hour rollback within 24h must be deduplicated into 1 alert');

  // 4. Genuine local DB deletion (73 -> 71 files, -31 steps) MUST fire odometer.shrink
  now += 10 * 60_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${member.token}` },
    body: {
      deviceId: 'win_dev_1',
      odometer: { dbFiles: 71, allTimeSteps: 19_000, allTimeTokens: 3_180_000_000 },
      buckets: [],
    },
  });
  const ovDel = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.equal(ovDel.integrityEvents.filter((e) => e.kind === 'odometer.shrink').length, 1);
});

test('security audit v0.6.40: admin session key binding, no cookie self-renewal, /auth/me & /sync rate limits, zero-token estUsd & model cap, HSTS, and UI sessionStorage removal', async () => {
  const db = createSqliteAdapter(':memory:');
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  const app1 = createApp({
    db,
    adminKey: 'admin-key-v1',
    publicBaseUrl: 'https://sec.example.com',
    nowFn: () => now,
  });
  const req1 = (path, { method = 'GET', headers = {}, body } = {}) =>
    app1(
      new Request(`https://sec.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  // 1. Mint admin cookie via /api/auth/admin-session with direct X-Admin-Key
  const loginRes = await req1('/api/auth/admin-session', {
    method: 'POST',
    headers: { 'X-Admin-Key': 'admin-key-v1', 'X-Requested-With': 'agy-family' },
    body: {},
  });
  assert.equal(loginRes.status, 200);
  assert.ok((loginRes.headers.get('strict-transport-security') || '').includes('max-age='));
  const adminCookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(adminCookie.startsWith('agf_session='));

  // 2. Existing admin cookie CANNOT self-renew via /api/auth/admin-session (401)
  const selfRenew = await req1('/api/auth/admin-session', {
    method: 'POST',
    headers: { Cookie: adminCookie, 'X-Requested-With': 'agy-family', 'CF-Connecting-IP': '198.51.100.10' },
    body: {},
  });
  assert.equal(selfRenew.status, 401);

  // 3. Rotating AGY_FAMILY_ADMIN_KEY immediately invalidates existing admin session cookie
  assert.equal((await req1('/api/admin/overview', { headers: { Cookie: adminCookie } })).status, 200);
  const app2 = createApp({
    db,
    adminKey: 'admin-key-v2-rotated',
    publicBaseUrl: 'https://sec.example.com',
    nowFn: () => now,
  });
  const rotatedOv = await app2(
    new Request('https://sec.example.com/api/admin/overview', {
      headers: { Cookie: adminCookie, 'CF-Connecting-IP': '198.51.100.11' },
    }),
  );
  assert.equal(rotatedOv.status, 401);

  // 4. Brute force on GET /api/auth/me with wrong X-Admin-Key hits 429
  for (let i = 0; i < 5; i++) {
    const r = await req1('/api/auth/me', {
      headers: { 'X-Admin-Key': `wrong-${i}`, 'CF-Connecting-IP': '198.51.100.20' },
    });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).authenticated, false);
  }
  const meLocked = await req1('/api/auth/me', {
    headers: { 'X-Admin-Key': 'wrong-6', 'CF-Connecting-IP': '198.51.100.20' },
  });
  assert.equal(meLocked.status, 429);
  assert.ok(Number(meLocked.headers.get('retry-after')) > 0);

  // 5. Brute force on POST /api/sync with invalid Bearer hits 429
  for (let i = 0; i < 5; i++) {
    const r = await req1('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer bogus-${i}`, 'CF-Connecting-IP': '198.51.100.21' },
      body: { deviceId: 'd1', buckets: [] },
    });
    assert.equal(r.status, 401);
  }
  const syncLocked = await req1('/api/sync', {
    method: 'POST',
    headers: { Authorization: 'Bearer bogus-6', 'CF-Connecting-IP': '198.51.100.21' },
    body: { deviceId: 'd1', buckets: [] },
  });
  assert.equal(syncLocked.status, 429);

  // 6. Malformed %ZZ path returns 400 (not 500)
  const badPct = await req1('/api/board/member/%ZZ');
  assert.equal(badPct.status, 400);

  // 7. POST /api/sync rejects zero-token estUsd poisoning, caps unknown models, and forces source='sync'
  const mem = await (
    await req1('/api/admin/members', {
      method: 'POST',
      headers: { 'X-Admin-Key': 'admin-key-v1' },
      body: { name: 'PoisonTest', role: 'manager' },
    })
  ).json();
  // Set an admin manual quota at now + 10s
  await req1('/api/admin/master-quota', {
    method: 'POST',
    headers: { 'X-Admin-Key': 'admin-key-v1' },
    body: { geminiWeeklyPct: 88, source: 'manual', observedAt: now + 10_000 },
  });

  const manyModels = Array.from({ length: 20 }, (_, idx) => ({
    hourMs: now,
    source: 'cli',
    model: `CustomUnknownModel-${idx}`,
    inputTokens: 1_000,
    outputTokens: 100,
    cacheReadTokens: 0,
    steps: 1,
  }));
  const syncRes = await (
    await req1('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${mem.token}`, 'CF-Connecting-IP': '198.51.100.22' },
      body: {
        deviceId: 'dev_sec_1',
        buckets: [
          {
            hourMs: now,
            source: 'cli',
            model: 'Gemini 4 Neon',
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            steps: 1,
            estUsd: 999999,
          },
          ...manyModels,
        ],
        subscriptionQuota: {
          geminiWeeklyPct: 1,
          source: 'manual',
          observedAt: now - 60_000,
        },
      },
    })
  ).json();
  assert.equal(syncRes.ok, true);
  const board = await (await req1('/api/board?period=today')).json();
  assert.ok(board.summary.totalUsd < 1, `Zero-token estUsd must not poison totals (got ${board.summary.totalUsd})`);
  assert.ok(board.modelBreakdown.length <= 14, `Unknown model cardinality must be capped (got ${board.modelBreakdown.length})`);
  // Older client sync with spoofed source='manual' MUST NOT overwrite newer admin manual quota (88%)
  assert.equal(board.masterSubscriptionQuota.gemini.weeklyPct, 88);

  // 8. Dashboard UI no longer persists agf_admin_key in sessionStorage
  const html = renderDashboardHtml({ boardTitle: 'Test' });
  assert.equal(html.includes("sessionStorage.setItem('agf_admin_key'"), false);

  db.close();
});

test('security audit v0.6.40: webhook SSRF bypass matrix (IPv6-mapped, trailing dot, CGNAT, creds, non-443, redirects, 8KB cap)', async () => {
  const blockedUrls = [
    'https://[::ffff:127.0.0.1]/hook',
    'https://[::ffff:169.254.169.254]/latest/meta-data/',
    'https://[::]/hook',
    'https://[::1]/hook',
    'https://[64:ff9b::7f00:1]/hook',
    'https://[fe80::1]/hook',
    'https://[fc00::1]/hook',
    'https://localhost./hook',
    'https://metadata.google.internal./computeMetadata/v1/',
    'https://metadata.goog/computeMetadata/v1/',
    'https://100.64.0.1/hook',
    'https://user:pass@open.feishu.cn/open-apis/bot/v2/hook/abc',
    'https://open.feishu.cn:8443/open-apis/bot/v2/hook/abc',
  ];
  for (const u of blockedUrls) {
    assert.equal(validateWebhookUrl(u).ok, false, `Expected SSRF block for ${u}`);
  }
  assert.equal(validateWebhookUrl('https://open.feishu.cn/open-apis/bot/v2/hook/abc').ok, true);

  let seenRedirect = '';
  const redirectRes = await dispatchWebhook({
    url: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
    title: 't',
    message: 'm',
    fetchFn: async (_u, init) => {
      seenRedirect = init.redirect;
      return new Response('', { status: 302, headers: { Location: 'http://127.0.0.1/' } });
    },
  });
  assert.equal(seenRedirect, 'error');
  assert.equal(redirectRes.sent, false);

  // Huge webhook response is truncated safely to <= 8KB without hanging/OOM
  const bigRes = await dispatchWebhook({
    url: 'https://hooks.example.com/notify',
    title: 't',
    message: 'm',
    fetchFn: async () => new Response('x'.repeat(200_000), { status: 500 }),
  });
  assert.equal(bigRes.sent, false);
  assert.ok(bigRes.error.length <= 200);
});

test('security audit v0.6.40: server-node rejects // protocol-relative URLs and ignores spoofed proxy IP headers by default', async () => {
  const srv = await startNodeServer({
    dbPath: ':memory:',
    port: 0,
    host: '127.0.0.1',
    adminKey: 'node-sec-key',
  });
  try {
    // 1. Raw HTTP request with protocol-relative //evil.com path MUST return 400
    const rawStatus = await new Promise((resolveDone, rejectDone) => {
      const sock = net.createConnection({ host: '127.0.0.1', port: srv.port }, () => {
        sock.write('GET //evil.com/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
      });
      let data = '';
      sock.on('data', (c) => {
        data += c.toString('utf8');
      });
      sock.on('end', () => resolveDone(data.split('\r\n')[0]));
      sock.on('error', rejectDone);
    });
    assert.ok(rawStatus.includes('400'), `Expected 400 for //evil.com path, got: ${rawStatus}`);

    // 2. Spoofed CF-Connecting-IP / X-Forwarded-For headers CANNOT bypass admin rate limit when TRUST_PROXY is off
    const base = `http://127.0.0.1:${srv.port}`;
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`${base}/api/admin/overview`, {
        headers: {
          'X-Admin-Key': `wrong-${i}`,
          'CF-Connecting-IP': `198.51.100.${i + 1}`,
          'X-Forwarded-For': `203.0.113.${i + 1}`,
        },
      });
      assert.equal(r.status, 401);
    }
    const locked = await fetch(`${base}/api/admin/overview`, {
      headers: {
        'X-Admin-Key': 'wrong-final',
        'CF-Connecting-IP': '198.51.100.99',
        'X-Forwarded-For': '203.0.113.99',
      },
    });
    assert.equal(locked.status, 429, 'Spoofed proxy headers must not reset per-IP rate limit');
  } finally {
    await srv.close();
  }
});

test('anti-tamper attribution v0.6.43: pool-specific & gradual cycle gaps, ghost-online pinpointing, quota outlier rejection, payload anomaly, version downgrade, and live auditDiagnostics', async () => {
  const { hashEmailSha256 } = await import('../packages/core/src/index.mjs');
  const db = createSqliteAdapter(':memory:');
  let now = Date.UTC(2026, 11, 3, 12, 0, 0);
  const resetWkIso = new Date(now + 6 * 86_400_000).toISOString();
  const app = createApp({
    db,
    adminKey: 'audit-attr-key',
    publicBaseUrl: 'https://audit.example.com',
    nowFn: () => now,
  });
  const adminHeaders = { 'X-Admin-Key': 'audit-attr-key' };
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://audit.example.com${path}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  const alice = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Alice', role: 'manager', email: 'alice@gmail.com' },
    })
  ).json();
  const bob = await (
    await req('/api/admin/members', {
      method: 'POST',
      headers: adminHeaders,
      body: { name: 'Bob', role: 'member', email: 'bob@gmail.com' },
    })
  ).json();
  const aliceHash = hashEmailSha256('alice@gmail.com');
  const bobHash = hashEmailSha256('bob@gmail.com');

  // 1. Initial baseline: Alice reports normal Gemini usage ($3+) & 100% Claude / 85% Gemini weekly quota; Bob is online with v0.6.43
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alice.token}` },
    body: {
      deviceId: 'dev_alice',
      client: { kind: 'cli', version: '0.6.43', platform: 'macOS' },
      account: { emailHash: aliceHash, source: 'cli-token' },
      buckets: [
        { hourMs: now, source: 'cli', model: 'Gemini 4 Neon', inputTokens: 1_500_000, outputTokens: 150_000, cacheReadTokens: 0, steps: 12 },
      ],
      subscriptionQuota: {
        emailHash: aliceHash,
        planTier: 'Google AI Pro',
        observedAt: now,
        buckets: {
          'gemini-weekly': { remainingFraction: 0.85, resetTime: resetWkIso },
          '3p-weekly': { remainingFraction: 1.0, resetTime: resetWkIso },
        },
      },
    },
  });
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: {
      deviceId: 'dev_bob',
      client: { kind: 'cli', version: '0.6.43', platform: 'Windows' },
      account: { emailHash: bobHash, source: 'cli-token' },
      buckets: [],
    },
  });

  // 2. Collaborative quota outlier spoofing: Bob claims gemini-weekly dropped to 10% 2 minutes after Alice verified 85%
  //    -> reconciler MUST reject Bob's spoofed 10% (keeping 85%) AND log a high-severity `quota.outlier` naming Bob!
  now += 2 * 60_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: {
      deviceId: 'dev_bob',
      client: { kind: 'cli', version: '0.6.43', platform: 'Windows' },
      account: { emailHash: bobHash, source: 'cli-token' },
      buckets: [],
      subscriptionQuota: {
        emailHash: bobHash,
        planTier: 'Google AI Pro',
        observedAt: now,
        buckets: {
          'gemini-weekly': { remainingFraction: 0.1, resetTime: resetWkIso },
        },
      },
    },
  });
  const boardAfterSpoof = await (await req('/api/board?period=today')).json();
  assert.equal(boardAfterSpoof.masterSubscriptionQuota.gemini.weeklyPct, 85, 'Spoofed low member quota must be rejected');
  const ovSpoof = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  const outlierEv = ovSpoof.integrityEvents.find((e) => e.kind === 'quota.outlier' && e.member_id === bob.member.id);
  assert.ok(outlierEv, 'Must log quota.outlier naming Bob');
  assert.equal(outlierEv.severity, 'high');

  // 3. Gradual drain ("温水煮青蛙") on Claude weekly pool (4% per step × 6 = 24% consumed) while Alice reports ONLY Gemini usage
  //    and Bob stays online sending empty heartbeats -> cycle-level quota.unattributed MUST fire AND auditDiagnostics flags gap!
  for (let i = 1; i <= 6; i++) {
    now += 15 * 60_000;
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}` },
      body: {
        deviceId: 'dev_alice',
        client: { kind: 'cli', version: '0.6.43', platform: 'macOS' },
        account: { emailHash: aliceHash, source: 'cli-token' },
        buckets: [
          { hourMs: now, source: 'cli', model: 'Gemini 4 Neon', inputTokens: 200_000 * i, outputTokens: 20_000 * i, cacheReadTokens: 0, steps: 2 * i },
        ],
        subscriptionQuota: {
          emailHash: aliceHash,
          planTier: 'Google AI Pro',
          observedAt: now,
          buckets: {
            'gemini-weekly': { remainingFraction: 0.85, resetTime: resetWkIso },
            '3p-weekly': { remainingFraction: (100 - i * 4) / 100, resetTime: resetWkIso },
          },
        },
      },
    });
  }
  const ovGradual = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  const unattrEv = ovGradual.integrityEvents.find((e) => e.kind === 'quota.unattributed');
  assert.ok(unattrEv, 'Cycle-level gradual drain on Claude pool must fire even when Gemini has activity');
  assert.equal(unattrEv.member_id, '__family__');
  assert.match(unattrEv.summary, /家庭待核对/);
  assert.equal(ovGradual.auditDiagnostics.hasGapWarning, true);
  assert.equal(ovGradual.auditDiagnostics.pools.find((p) => p.key === 'thirdParty').gapWarning, true);
  assert.equal(ovGradual.auditDiagnostics.members[0].id, bob.member.id, 'Suspect Bob must be ranked #1 in auditDiagnostics');

  // 4. Payload tamper anomaly (12 steps with only 120 total tokens -> 10 tok/step) & client version downgrade (0.6.43 -> 0.6.10)
  now += 10 * 60_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: {
      deviceId: 'dev_bob',
      client: { kind: 'cli', version: '0.6.10', platform: 'Windows' },
      account: { emailHash: bobHash, source: 'cli-token' },
      buckets: [
        { hourMs: now, source: 'cli', model: 'Claude Opus 4.6', inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, steps: 12 },
      ],
    },
  });
  const ovTamper = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.ok(
    ovTamper.integrityEvents.some((e) => e.kind === 'payload.anomaly' && e.member_id === bob.member.id),
    'Must log payload.anomaly for shrunken tokens-per-step',
  );
  assert.ok(
    ovTamper.integrityEvents.some((e) => e.kind === 'version.downgrade' && e.member_id === bob.member.id),
    'Must log version.downgrade when same device/client reverts semver',
  );

  // 5. Direct ghost.online pinpointing when Alice reports Claude usage & Bob is the sole remaining member (claiming mismatch)
  now += 20 * 60_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: {
      deviceId: 'dev_bob',
      client: { kind: 'cli', version: '0.6.43', platform: 'Windows' },
      account: { status: 'mismatch', source: 'cli-token' },
      buckets: [],
    },
  });
  now += 5 * 60_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alice.token}` },
    body: {
      deviceId: 'dev_alice',
      client: { kind: 'cli', version: '0.6.43', platform: 'macOS' },
      account: { emailHash: aliceHash, source: 'cli-token' },
      buckets: [
        { hourMs: now, source: 'cli', model: 'Claude Sonnet 4.6', inputTokens: 20_000, outputTokens: 2_000, cacheReadTokens: 0, steps: 1 },
      ],
      subscriptionQuota: {
        emailHash: aliceHash,
        planTier: 'Google AI Pro',
        observedAt: now,
        buckets: {
          '3p-weekly': { remainingFraction: 0.56, resetTime: resetWkIso }, // -20% acute drop!
        },
      },
    },
  });
  const ovPin = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.ok(
    ovPin.integrityEvents.some((e) => e.kind === 'ghost.online' && e.member_id === bob.member.id),
    'Sole non-reporting member claiming mismatch during an acute -20% Claude drop must be pinpointed as ghost.online',
  );

  // 6. Dashboard UI renders live diagnostics container & new event badges cleanly
  const html = renderDashboardHtml({ boardTitle: 'Audit Board' });
  assert.ok(html.includes('adminAuditDiag'));
  assert.ok(html.includes("'quota.outlier'"));
  assert.ok(html.includes("'payload.anomaly'"));
  assert.ok(html.includes("'version.downgrade'"));

  db.close();
});

test('advanced anti-tamper v0.6.45: multi-drop time-slice correlation, anonymous per-session odometer, and minimum client version gate', async () => {
  const db = createSqliteAdapter(':memory:');
  const { hashEmailSha256, buildSyncPayload } = await import('../packages/core/src/index.mjs');
  const { makeStepMetadata } = await import('./fixtures/usage.mjs');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { DatabaseSync } = await import('node:sqlite');

  let now = Date.UTC(2026, 9, 10, 10, 0, 0);
  const webhooks = [];
  const fetchFn = async (url, opts) => {
    webhooks.push({ url, body: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ code: 0 }), { status: 200 });
  };
  const app = createApp({ db, adminKey: 'adv_key', nowFn: () => now, fetchFn });
  const req = (path, { method = 'GET', headers = {}, body } = {}) =>
    app(
      new Request(`https://adv.example${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
    );
  const adminHeaders = { 'X-Admin-Key': 'adv_key' };

  const alice = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Alice', role: 'manager', email: 'alice@gmail.com' } })).json();
  const bob = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Bob', email: 'bob@gmail.com' } })).json();
  const charlie = await (await req('/api/admin/members', { method: 'POST', headers: adminHeaders, body: { name: 'Charlie', email: 'charlie@gmail.com' } })).json();
  const aliceHash = hashEmailSha256('alice@gmail.com');
  const bobHash = hashEmailSha256('bob@gmail.com');
  const charlieHash = hashEmailSha256('charlie@gmail.com');

  await req('/api/admin/settings', {
    method: 'PATCH',
    headers: adminHeaders,
    body: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/adv-test', webhookType: 'feishu' },
  });

  // 1. Minimum client version gate: invalid semver rejected (400), valid semver blocks outdated/missing clients (426)
  const badMinRes = await req('/api/admin/settings', { method: 'PATCH', headers: adminHeaders, body: { minClientVersion: 'not-a-semver' } });
  assert.equal(badMinRes.status, 400);
  const okMinRes = await req('/api/admin/settings', { method: 'PATCH', headers: adminHeaders, body: { minClientVersion: 'v0.6.45' } });
  assert.equal(okMinRes.status, 200);
  assert.equal((await okMinRes.json()).settings.minClientVersion, '0.6.45');

  const blockedOld = await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: { deviceId: 'bob_dev', client: { kind: 'cli', version: '0.6.40' }, account: { emailHash: bobHash }, buckets: [] },
  });
  assert.equal(blockedOld.status, 426);
  const blockedOldJson = await blockedOld.json();
  assert.equal(blockedOldJson.code, 'CLIENT_VERSION_TOO_OLD');
  assert.equal(blockedOldJson.minClientVersion, '0.6.45');

  const blockedSpoof = await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: { deviceId: 'bob_dev', client: { kind: 'cli', version: 'fake-ver' }, account: { emailHash: bobHash }, buckets: [] },
  });
  assert.equal(blockedSpoof.status, 426);

  const ovBlocked = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.equal(ovBlocked.integrityEvents.filter((e) => e.kind === 'version.blocked' && e.member_id === bob.member.id).length, 1, 'version.blocked must be logged and deduped');

  // Upgraded client passes cleanly
  const okNew = await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: {
      deviceId: 'bob_dev',
      client: { kind: 'cli', version: '0.6.45' },
      account: { emailHash: bobHash },
      odometer: { dbFiles: 2, allTimeSteps: 30, allTimeTokens: 500_000 },
      sessionWatermarks: [
        { id: '111111111111', steps: 20, tokens: 400_000, lastTsMs: now },
        { id: '222222222222', steps: 10, tokens: 100_000, lastTsMs: now - 3_600_000 },
        { id: '333333333333', steps: 15, tokens: 200_000, lastTsMs: now - 28 * 86_400_000 }, // >25d old
      ],
      buckets: [],
    },
  });
  assert.equal(okNew.status, 200);

  // 2. Per-conversation anonymous odometer catches deleting a 20-step chat EVEN WHEN total allTimeSteps grows via dummy chats!
  now += 15 * 60_000;
  webhooks.length = 0;
  const padRes = await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: {
      deviceId: 'bob_dev',
      client: { kind: 'cli', version: '0.6.45' },
      account: { emailHash: bobHash },
      // Total dbFiles and allTimeSteps BOTH went UP, trying to disguise deleting the 20-step conversation!
      odometer: { dbFiles: 5, allTimeSteps: 40, allTimeTokens: 600_000 },
      sessionWatermarks: [
        // 111111111111 (20 steps, recent) VANISHED! 333333333333 (>25d old) aged out cleanly (must NOT false-alarm)
        { id: '222222222222', steps: 10, tokens: 100_000, lastTsMs: now - 3_600_000 },
        { id: '444444444444', steps: 10, tokens: 150_000, lastTsMs: now },
        { id: '555555555555', steps: 10, tokens: 150_000, lastTsMs: now },
        { id: '666666666666', steps: 10, tokens: 200_000, lastTsMs: now },
      ],
      buckets: [],
    },
  });
  assert.equal(padRes.status, 200);
  const ovSess = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  const sessEvs = ovSess.integrityEvents.filter((e) => e.kind === 'session.wipe' && e.member_id === bob.member.id);
  assert.equal(sessEvs.length, 1, 'Vanished 20-step active conversation must trigger session.wipe despite higher total steps');
  assert.equal(sessEvs[0].severity, 'high');
  assert.match(sessEvs[0].summary, /1 个近期活跃会话消失（共 20 轮）/);
  assert.ok(webhooks.some((w) => w.body.content.text.includes('单会话记录异常')));

  // Next sync with same missing session must NOT duplicate session.wipe (already marked flagged)
  now += 7 * 3_600_000;
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${bob.token}` },
    body: {
      deviceId: 'bob_dev',
      client: { kind: 'cli', version: '0.6.45' },
      account: { emailHash: bobHash },
      odometer: { dbFiles: 5, allTimeSteps: 40, allTimeTokens: 600_000 },
      sessionWatermarks: [
        { id: '222222222222', steps: 10, tokens: 100_000, lastTsMs: now - 8 * 3_600_000 },
        { id: '444444444444', steps: 10, tokens: 150_000, lastTsMs: now - 7 * 3_600_000 },
        { id: '555555555555', steps: 10, tokens: 150_000, lastTsMs: now - 7 * 3_600_000 },
        { id: '666666666666', steps: 10, tokens: 200_000, lastTsMs: now - 7 * 3_600_000 },
      ],
      buckets: [],
    },
  });
  const ovSess2 = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  assert.equal(ovSess2.integrityEvents.filter((e) => e.kind === 'session.wipe').length, 1, 'Already-flagged vanished session must not repeat-alert');

  // Verify buildSyncPayload produces zero-PII 12-hex anonymous sessionWatermarks from real local SQLite files
  const tmpHome = mkdtempSync(join(tmpdir(), 'agf-sess-'));
  try {
    const convDir = join(tmpHome, '.gemini', 'antigravity-cli', 'conversations');
    mkdirSync(convDir, { recursive: true });
    const secretName = 'secret-project-payroll-chat.db';
    const localDb = new DatabaseSync(join(convDir, secretName));
    localDb.exec('CREATE TABLE steps (step_type INTEGER, status INTEGER, metadata BLOB)');
    for (let i = 0; i < 3; i++) {
      localDb.prepare('INSERT INTO steps VALUES (15, 3, ?)').run(makeStepMetadata({ tsMs: now - i * 1000, modelEnum: 1535, input: 1000, output: 200, cacheRead: 0, thinking: 0 }));
    }
    localDb.close();
    const scanOut = await buildSyncPayload({
      deviceId: 'dev_anon_1',
      home: tmpHome,
      activeEmailHash: '',
      refreshPersonalQuota: false,
      now,
    });
    assert.equal(scanOut.payload.sessionWatermarks.length, 1);
    assert.match(scanOut.payload.sessionWatermarks[0].id, /^[a-f0-9]{12}$/);
    assert.equal(scanOut.payload.sessionWatermarks[0].steps, 3);
    assert.ok(!JSON.stringify(scanOut.payload).includes('payroll'), 'Conversation filename must NEVER leave device');
  } finally {
    rmSync(tmpHome, { recursive: true, force: true });
  }

  // Clear minClientVersion gate so remaining test runs flexibly
  await req('/api/admin/settings', { method: 'PATCH', headers: adminHeaders, body: { minClientVersion: '' } });

  // 3. Multi-drop time-slice intersection correlation across 3 separate unattributed drops
  const resetWkIso = new Date(now + 5 * 86_400_000).toISOString();
  // Establish initial 100% Claude weekly quota
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${alice.token}` },
    body: {
      deviceId: 'alice_dev',
      client: { kind: 'cli', version: '0.6.45' },
      account: { emailHash: aliceHash },
      buckets: [{ hourMs: now, source: 'cli', model: 'Claude Sonnet 4.6', inputTokens: 100_000, outputTokens: 10_000, steps: 2 }],
      subscriptionQuota: { emailHash: aliceHash, observedAt: now, buckets: { '3p-weekly': { remainingFraction: 1.0, resetTime: resetWkIso } } },
    },
  });
  await req('/api/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${charlie.token}` },
    body: {
      deviceId: 'charlie_dev',
      client: { kind: 'cli', version: '0.6.45' },
      account: { emailHash: charlieHash },
      buckets: [{ hourMs: now, source: 'cli', model: 'Claude Sonnet 4.6', inputTokens: 100_000, outputTokens: 10_000, steps: 2 }],
    },
  });

  // Simulate 3 separate acute -10% unattributed drops spaced 2h apart:
  // Bob claims mismatch on all 3; Alice reports small Claude usage on all 3 (below -10% explain threshold when drop >= 15%, so use -16% drop with $0.15 Alice usage, Charlie reports on 2 of 3 drops)
  const dropFractions = [0.84, 0.68, 0.52];
  for (let i = 0; i < dropFractions.length; i++) {
    now += 2 * 3_600_000;
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bob.token}` },
      body: { deviceId: 'bob_dev', client: { kind: 'cli', version: '0.6.45' }, account: { status: 'mismatch' }, buckets: [] },
    });
    if (i < 2) {
      // Charlie reports healthy Claude usage ($0.45) on drops 0 and 1, offline on drop 2
      await req('/api/sync', {
        method: 'POST',
        headers: { Authorization: `Bearer ${charlie.token}` },
        body: {
          deviceId: 'charlie_dev',
          client: { kind: 'cli', version: '0.6.45' },
          account: { emailHash: charlieHash },
          buckets: [{ hourMs: now, source: 'cli', model: 'Claude Sonnet 4.6', inputTokens: 100_000, outputTokens: 10_000, steps: 2 }],
        },
      });
    }
    await req('/api/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.token}` },
      body: {
        deviceId: 'alice_dev',
        client: { kind: 'cli', version: '0.6.45' },
        account: { emailHash: aliceHash },
        buckets: [{ hourMs: now, source: 'cli', model: 'Claude Sonnet 4.6', inputTokens: 50_000, outputTokens: 5_000, steps: 1 }],
        subscriptionQuota: { emailHash: aliceHash, observedAt: now, buckets: { '3p-weekly': { remainingFraction: dropFractions[i], resetTime: resetWkIso } } },
      },
    });
  }

  const ovCorr = await (await req('/api/admin/overview', { headers: adminHeaders })).json();
  const corr = ovCorr.auditDiagnostics.dropCorrelation;
  assert.equal(corr.totalSnapshots, 3, 'Must persist 3 distinct unattributed drop snapshots');
  const bobDiag = ovCorr.auditDiagnostics.members.find((m) => m.id === bob.member.id);
  const charlieDiag = ovCorr.auditDiagnostics.members.find((m) => m.id === charlie.member.id);
  const aliceDiag = ovCorr.auditDiagnostics.members.find((m) => m.id === alice.member.id);
  assert.equal(bobDiag.dropHits, 3);
  assert.equal(bobDiag.dropTotal, 3);
  assert.equal(bobDiag.dropCorrelationPct, 100);
  assert.equal(bobDiag.dropBreakdown.mismatch, 3);
  assert.equal(charlieDiag.dropHits, 1);
  assert.equal(charlieDiag.dropCorrelationPct, 33);
  assert.equal(aliceDiag.dropHits, 0);
  assert.equal(ovCorr.auditDiagnostics.members[0].id, bob.member.id, 'Repeat 100%-correlated culprit Bob must rank #1');

  // 4. Dashboard UI includes version gate input, new event tags, and drop correlation summary
  const html = renderDashboardHtml({ boardTitle: 'Adv Audit' });
  assert.ok(html.includes('setMinClientVer'));
  assert.ok(html.includes("'session.wipe'"));
  assert.ok(html.includes("'version.blocked'"));
  assert.ok(html.includes('dropCorrelation'));

  db.close();
});
