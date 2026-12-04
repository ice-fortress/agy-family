// Framework-free Web Standard Fetch API server shared across Cloudflare Workers (D1)
// and Docker / Node.js (built-in node:sqlite).

import { encodeInviteUri } from '../../core/src/invite.mjs';
import { MAX_BUCKETS_PER_SYNC } from '../../core/src/buckets.mjs';
import { clampSyncIntervalSeconds } from '../../core/src/sync-interval-policy.mjs';
import { estimateUsageUsd, isKnownModelRate } from '../../core/src/pricing.mjs';
import { normalizeModelName } from '../../core/src/protobuf.mjs';
import { randomId, randomToken, sha256Hex, timingSafeEqualStr } from './crypto.mjs';
import { acceptedCoverage, deviceCoverageSql, recordPoolChanges } from './usage-coverage.mjs';
import { ensureSchema, MAX_FAMILY_MEMBERS } from './schema.mjs';
import {
  buildAdminAuditDiagnostics,
  buildBoardCsv,
  buildBoardPayload,
  buildEffectivePricingTable,
  buildMemberDetailPayload,
  checkOfflineMembersAndAlert,
  classifyQuotaPoolForModel,
  computeBucketUsdServer,
  computeCreditsReconciliation,
  computeMemberCapsSnapshot,
  evaluateQuotaProgress,
  getPeriodWindow,
  loadAllSubscriptionQuotas,
  loadMasterSubscriptionQuota,
  loadSettings,
  normalizeSubscriptionQuotaPayload,
  resolveFamilyQuotas,
  roundUsd,
  syncServerPricingCache,
} from './stats.mjs';
import { FAVICON_SVG, renderDashboardHtml } from './ui.mjs';
import { dispatchWebhook, sendDedupedAlert, validateWebhookUrl } from './webhooks.mjs';

export const SERVER_VERSION = '0.6.45';
const MAX_DEVICES_PER_MEMBER = 8;
const MAX_TOKENS_PER_BUCKET = 500_000_000;
const MAX_STEPS_PER_BUCKET = 50_000;
const MAX_UNKNOWN_MODELS_PER_SYNC = 12;
const BATCH_CHUNK_SIZE = 50;
const TICKET_TOKEN_RE = /^agt_[a-f0-9]{32,96}$/;
const SESSION_TOKEN_RE = /^ags_[a-f0-9]{32,96}$/;
const ALLOWED_SETTINGS_KEYS = new Set([
  'boardTitle',
  'defaultDailyCapUsd',
  'defaultWeeklyCapUsd',
  'defaultCycleCapUsd',
  'cycleResetDay',
  'warnPct',
  'offlineAlertHours',
  'syncIntervalSeconds',
  'timezoneOffsetMin',
  'creditsPerUsd',
  'poolTotalCredits',
  'monthlyPlanCost',
  'monthlyPlanCurrency',
  'customPricing',
  'webhookUrl',
  'webhookType',
  'boardAccessMode',
  'boardViewKey',
  'maskPublicEmail',
  'maskPublicIp',
  'minClientVersion',
]);

const SESSION_COOKIE_NAME = 'agf_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_TTL_SEC = 7 * 24 * 60 * 60;

function parseCookieValue(request, name) {
  const header = request.headers.get('cookie') || '';
  if (!header) return '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return '';
}

function isHttpsRequest(request, url, publicBaseUrl = '') {
  if (url.protocol === 'https:') return true;
  const proto = (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  if (String(publicBaseUrl || '').trim().toLowerCase().startsWith('https://')) return true;
  return false;
}

function buildSessionCookie(value, request, url, maxAgeSec = SESSION_TTL_SEC, publicBaseUrl = '') {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (isHttpsRequest(request, url, publicBaseUrl)) parts.push('Secure');
  return parts.join('; ');
}

function safeDecodeURIComponent(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, 'Malformed URL path encoding.');
  }
}

function encodeSessionSnapshot({ memberTokenHash = null, adminKeyHash = null, scope = 'member' }) {
  if (scope === 'admin') {
    if (!adminKeyHash) return null;
    return memberTokenHash ? `${memberTokenHash}|admin:${adminKeyHash}` : `admin:${adminKeyHash}`;
  }
  return memberTokenHash || null;
}

function parseSessionSnapshot(snapshot) {
  const raw = String(snapshot || '');
  if (!raw) return { memberTokenHash: null, adminKeyHash: null };
  if (raw.startsWith('admin:')) {
    return { memberTokenHash: null, adminKeyHash: raw.slice(6) || null };
  }
  const idx = raw.indexOf('|admin:');
  if (idx >= 0) {
    return {
      memberTokenHash: raw.slice(0, idx) || null,
      adminKeyHash: raw.slice(idx + 7) || null,
    };
  }
  return { memberTokenHash: raw, adminKeyHash: null };
}

function renderTicketErrorHtml(title, detail) {
  const escHtml = (s) =>
    String(s || '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(title)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f7f4;color:#26251e;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:24px}.card{max-width:420px;width:100%;background:#fff;border:1px solid rgba(38,37,30,.12);border-radius:12px;padding:24px;box-shadow:0 8px 24px rgba(38,37,30,.06)}h1{margin:0 0 8px;font-size:17px;font-weight:600}p{margin:0 0 14px;font-size:13px;line-height:1.6;color:#626058}code{display:block;padding:10px 12px;border-radius:8px;background:#f2f1ed;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;color:#26251e;margin-bottom:14px}a{display:inline-block;padding:7px 14px;border-radius:8px;background:#26251e;color:#fff;text-decoration:none;font-size:12.5px;font-weight:500}</style></head><body><div class="card"><h1>${escHtml(title)}</h1><p>${escHtml(detail)}</p><code>agy-family open</code><a href="/">返回看板首页</a></div></body></html>`;
}

function parseQuotaPctInput(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(100, Math.round(n * 10) / 10);
}

function maskEmailHintServer(cleanEmail) {
  const at = cleanEmail.indexOf('@');
  if (at <= 0) return '';
  const local = cleanEmail.slice(0, at);
  const domain = cleanEmail.slice(at + 1);
  if (local.length <= 1) return `***@${domain}`;
  if (local.length === 2) return `${local[0]}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

async function parseMemberEmailInput(rawVal) {
  if (rawVal === undefined) return { action: 'keep' };
  if (rawVal === null) return { action: 'clear', hash: null, email: null, hint: null };
  const s = String(rawVal).trim().toLowerCase();
  if (!s || s === '-' || s === 'clear' || s === 'unbind' || s === 'none') {
    return { action: 'clear', hash: null, email: null, hint: null };
  }
  if (/^[a-f0-9]{64}$/.test(s)) {
    return { action: 'set', hash: s, email: null, hint: 'sha256:***' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
    throw new HttpError(400, 'Invalid Google Family email format (e.g. alice@gmail.com, or "-" to unbind).');
  }
  const hash = await sha256Hex(s);
  return { action: 'set', hash, email: s, hint: maskEmailHintServer(s) };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function jsonRes(body, status = 200, extraHeaders = {}, { allowCors = true } = {}) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  };
  if (allowCors) {
    headers['Access-Control-Allow-Origin'] = '*';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-View-Key';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function adminJsonRes(body, status = 200, extraHeaders = {}) {
  return jsonRes(body, status, extraHeaders, { allowCors: false });
}

function htmlRes(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}

function extractClientIp(request) {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim().slice(0, 64);
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim().slice(0, 64);
  const xri = request.headers.get('x-real-ip');
  if (xri) return xri.trim().slice(0, 64);
  return 'local';
}

function extractClientGeo(request) {
  const cf = request && typeof request === 'object' && request.cf && typeof request.cf === 'object' ? request.cf : null;
  const country = String(cf?.country || request.headers.get('cf-ipcountry') || '')
    .trim()
    .toUpperCase()
    .slice(0, 8);
  const city = String(cf?.city || '')
    .trim()
    .slice(0, 48);
  return {
    country: country && country !== 'XX' && country !== 'T1' ? country : '',
    city,
  };
}

function normalizeClientPlatform(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'darwin' || s === 'macos' || s === 'mac') return 'macOS';
  if (s === 'win32' || s === 'windows' || s === 'win') return 'Windows';
  if (s === 'linux') return 'Linux';
  return '';
}

const UPSERT_MEMBER_DEVICE_SQL = `INSERT INTO member_devices
  (member_id, device_id, platform, client_kind, client_version, last_ip, last_country, last_city, last_seen_at, first_seen_at)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
 ON CONFLICT (member_id, device_id)
 DO UPDATE SET
   platform = CASE WHEN excluded.platform != '' THEN excluded.platform ELSE member_devices.platform END,
   client_kind = excluded.client_kind,
   client_version = CASE WHEN excluded.client_version != '' THEN excluded.client_version ELSE member_devices.client_version END,
   last_ip = CASE WHEN excluded.last_ip != '' AND excluded.last_ip != 'local' THEN excluded.last_ip ELSE COALESCE(member_devices.last_ip, excluded.last_ip) END,
   last_country = CASE WHEN excluded.last_country != '' THEN excluded.last_country ELSE member_devices.last_country END,
   last_city = CASE WHEN excluded.last_city != '' THEN excluded.last_city ELSE member_devices.last_city END,
   last_seen_at = excluded.last_seen_at`;

const UPSERT_SUBSCRIPTION_QUOTA_SQL = `INSERT INTO subscription_quotas
  (scope, member_id, account_label, plan_tier, gemini_5h_pct, gemini_5h_reset_at, gemini_weekly_pct, gemini_weekly_reset_at, third_party_5h_pct, third_party_5h_reset_at, third_party_weekly_pct, third_party_weekly_reset_at, source, observed_at, updated_at)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
 ON CONFLICT (scope)
 DO UPDATE SET
   member_id = COALESCE(excluded.member_id, subscription_quotas.member_id),
   account_label = CASE WHEN excluded.account_label != '' THEN excluded.account_label ELSE subscription_quotas.account_label END,
   plan_tier = CASE WHEN excluded.plan_tier != '' THEN excluded.plan_tier ELSE subscription_quotas.plan_tier END,
   gemini_5h_pct = COALESCE(excluded.gemini_5h_pct, subscription_quotas.gemini_5h_pct),
   gemini_5h_reset_at = CASE WHEN excluded.gemini_5h_pct IS NOT NULL THEN excluded.gemini_5h_reset_at ELSE subscription_quotas.gemini_5h_reset_at END,
   gemini_weekly_pct = COALESCE(excluded.gemini_weekly_pct, subscription_quotas.gemini_weekly_pct),
   gemini_weekly_reset_at = CASE WHEN excluded.gemini_weekly_pct IS NOT NULL THEN excluded.gemini_weekly_reset_at ELSE subscription_quotas.gemini_weekly_reset_at END,
   third_party_5h_pct = COALESCE(excluded.third_party_5h_pct, subscription_quotas.third_party_5h_pct),
   third_party_5h_reset_at = CASE WHEN excluded.third_party_5h_pct IS NOT NULL THEN excluded.third_party_5h_reset_at ELSE subscription_quotas.third_party_5h_reset_at END,
   third_party_weekly_pct = COALESCE(excluded.third_party_weekly_pct, subscription_quotas.third_party_weekly_pct),
   third_party_weekly_reset_at = CASE WHEN excluded.third_party_weekly_pct IS NOT NULL THEN excluded.third_party_weekly_reset_at ELSE subscription_quotas.third_party_weekly_reset_at END,
   source = excluded.source,
   observed_at = excluded.observed_at,
   updated_at = excluded.updated_at
 WHERE excluded.observed_at >= subscription_quotas.observed_at OR excluded.source = 'manual'`;

function buildSubscriptionQuotaParams(scope, memberId, norm, now) {
  return [
    scope,
    memberId || null,
    norm.accountLabel || '',
    norm.planTier || '',
    norm.gemini5hPct,
    norm.gemini5hResetAt,
    norm.geminiWeeklyPct,
    norm.geminiWeeklyResetAt,
    norm.thirdParty5hPct,
    norm.thirdParty5hResetAt,
    norm.thirdPartyWeeklyPct,
    norm.thirdPartyWeeklyResetAt,
    norm.source || 'sync',
    norm.observedAt || now,
    now,
  ];
}

function fmtShortCountdownZh(resetAt, now) {
  if (!resetAt || resetAt <= now) return '';
  const mins = Math.max(1, Math.round((resetAt - now) / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? (m > 0 ? `约 ${h}h ${m}m 后重置` : `约 ${h}h 后重置`) : `约 ${m}m 后重置`;
}

function fmtBoardHourZh(hourMs, timezoneOffsetMin = 480) {
  const local = new Date(Number(hourMs) + (Number(timezoneOffsetMin) || 0) * 60_000);
  const mo = local.getUTCMonth() + 1;
  const d = local.getUTCDate();
  const h = String(local.getUTCHours()).padStart(2, '0');
  return `${mo}/${d} ${h}:00`;
}

const MAX_SESSION_WATERMARKS_STORED = 96;
const MAX_SESSION_WATERMARKS_INCOMING = 64;

function evaluateSessionWatermarks({ prevJson, incomingSessions, now }) {
  const DAY_MS = 24 * 3_600_000;
  let prevMap = {};
  if (prevJson && typeof prevJson === 'string') {
    try {
      const parsed = JSON.parse(prevJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) prevMap = parsed;
    } catch {
      prevMap = {};
    }
  }
  if (!Array.isArray(incomingSessions)) {
    return { nextJson: prevJson || null, vanishedCount: 0, vanishedSteps: 0, shrunkenCount: 0, shrunkenSteps: 0 };
  }

  const incomingList = [];
  const incomingMap = new Map();
  for (const raw of incomingSessions) {
    if (incomingList.length >= MAX_SESSION_WATERMARKS_INCOMING) break;
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id || '').trim().toLowerCase();
    if (!/^[a-f0-9]{8,16}$/.test(id)) continue;
    if (incomingMap.has(id)) continue;
    const steps = Math.max(0, Math.min(500_000, Math.floor(Number(raw.steps) || 0)));
    const tokens = Math.max(0, Math.floor(Number(raw.tokens) || 0));
    const lastTsMs = Math.max(0, Math.floor(Number(raw.lastTsMs) || 0));
    const item = { id, steps, tokens, lastTsMs };
    incomingList.push(item);
    incomingMap.set(id, item);
  }

  const recentWindowStart = now - 25 * DAY_MS;
  const hitCap = incomingList.length >= MAX_SESSION_WATERMARKS_INCOMING;
  const minIncomingTs = hitCap
    ? incomingList.reduce((min, x) => (x.lastTsMs > 0 && x.lastTsMs < min ? x.lastTsMs : min), Infinity)
    : 0;

  let vanishedCount = 0;
  let vanishedSteps = 0;
  let shrunkenCount = 0;
  let shrunkenSteps = 0;

  const nextMap = {};
  for (const [id, rawPrev] of Object.entries(prevMap)) {
    if (!/^[a-f0-9]{8,16}$/.test(id) || !rawPrev || typeof rawPrev !== 'object') continue;
    const prevS = Math.max(0, Math.floor(Number(rawPrev.s) || 0));
    const prevT = Math.max(0, Math.floor(Number(rawPrev.t) || 0));
    const prevTs = Math.max(0, Math.floor(Number(rawPrev.ts) || 0));
    const alreadyFlagged = Boolean(rawPrev.f);
    const cur = incomingMap.get(id);

    if (cur) {
      if (!alreadyFlagged && prevS >= 8 && cur.steps <= prevS - 5 && cur.steps < prevS * 0.75) {
        shrunkenCount += 1;
        shrunkenSteps += prevS - cur.steps;
        nextMap[id] = { s: Math.max(prevS, cur.steps), t: Math.max(prevT, cur.tokens), ts: Math.max(prevTs, cur.lastTsMs), f: 1 };
      } else {
        nextMap[id] = {
          s: Math.max(prevS, cur.steps),
          t: Math.max(prevT, cur.tokens),
          ts: Math.max(prevTs, cur.lastTsMs),
          ...(alreadyFlagged && cur.steps < prevS ? { f: 1 } : {}),
        };
      }
    } else {
      const withinSafeWindow = prevTs >= recentWindowStart && (!hitCap || prevTs > minIncomingTs);
      if (!alreadyFlagged && withinSafeWindow && prevS >= 8) {
        vanishedCount += 1;
        vanishedSteps += prevS;
        nextMap[id] = { s: prevS, t: prevT, ts: prevTs, f: 1 };
      } else if (prevTs >= now - 35 * DAY_MS) {
        nextMap[id] = { s: prevS, t: prevT, ts: prevTs, ...(alreadyFlagged ? { f: 1 } : {}) };
      }
    }
  }

  for (const cur of incomingList) {
    if (!nextMap[cur.id]) {
      nextMap[cur.id] = { s: cur.steps, t: cur.tokens, ts: cur.lastTsMs };
    }
  }

  // Keep map compact (at most 96 most recent sessions) so D1 storage stays under ~4 KB per device.
  const entries = Object.entries(nextMap)
    .sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0) || (b[1].s || 0) - (a[1].s || 0))
    .slice(0, MAX_SESSION_WATERMARKS_STORED);
  const pruned = Object.fromEntries(entries);
  return {
    nextJson: JSON.stringify(pruned),
    vanishedCount,
    vanishedSteps,
    shrunkenCount,
    shrunkenSteps,
  };
}

function compareSemverStr(a, b) {
  const re = /^v?(\d+)\.(\d+)\.(\d+)/i;
  const ma = String(a || '').trim().match(re);
  const mb = String(b || '').trim().match(re);
  if (!ma || !mb) return 0;
  for (let i = 1; i <= 3; i++) {
    const da = Number(ma[i]);
    const db = Number(mb[i]);
    if (da !== db) return da < db ? -1 : 1;
  }
  return 0;
}

async function maybeAlertLowMasterQuota({ db, masterQuota, settings, now, fetchFn }) {
  if (!masterQuota?.configured || !settings?.webhookUrl) return;
  const tierTag = masterQuota.planTier ? ` (${masterQuota.planTier})` : '';
  const g5h = masterQuota.gemini?.fiveHourPct;
  const gWk = masterQuota.gemini?.weeklyPct;
  const tp5h = masterQuota.thirdParty?.fiveHourPct;
  const tpWk = masterQuota.thirdParty?.weeklyPct;

  if (gWk !== null && gWk <= 15) {
    const winKey = masterQuota.gemini.weeklyResetAt || Math.floor(now / (24 * 3_600_000));
    await sendDedupedAlert({
      db,
      alertKey: `master:quota:gemini-weekly:${winKey}`,
      kind: 'master.quota.low',
      title: `[${settings.boardTitle}] 主号 Gemini 周订阅额度偏低`,
      message: `主号${tierTag} Gemini 周额度仅剩 ${gWk}%（5h 剩余 ${g5h ?? '—'}%）。请注意合理安排高频 Agent 任务。`,
      settings,
      payload: { scope: 'master', pool: 'gemini-weekly', remainingPct: gWk },
      now,
      fetchFn,
    });
  }
  if (tpWk !== null && tpWk <= 15) {
    const winKey = masterQuota.thirdParty.weeklyResetAt || Math.floor(now / (24 * 3_600_000));
    await sendDedupedAlert({
      db,
      alertKey: `master:quota:3p-weekly:${winKey}`,
      kind: 'master.quota.low',
      title: `[${settings.boardTitle}] 主号 Claude 周订阅额度偏低`,
      message: `主号${tierTag} Claude 周额度仅剩 ${tpWk}%（5h 剩余 ${tp5h ?? '—'}%）。`,
      settings,
      payload: { scope: 'master', pool: '3p-weekly', remainingPct: tpWk },
      now,
      fetchFn,
    });
  }
  if (g5h !== null && g5h <= 0.5 && (gWk === null || gWk > 0.5)) {
    const winKey = masterQuota.gemini.fiveHourResetAt || Math.floor(now / (5 * 3_600_000));
    const cd = fmtShortCountdownZh(masterQuota.gemini.fiveHourResetAt, now);
    await sendDedupedAlert({
      db,
      alertKey: `master:quota:gemini-5h:${winKey}`,
      kind: 'master.quota.limited',
      title: `[${settings.boardTitle}] 主号 Gemini 5h 额度已触发限速`,
      message: `主号${tierTag} Gemini 5h 额度已耗尽（${g5h}%），周额度剩余 ${gWk ?? '—'}%${cd ? `，${cd}` : ''}。`,
      settings,
      payload: { scope: 'master', pool: 'gemini-5h', remainingPct: g5h, weeklyRemainingPct: gWk },
      now,
      fetchFn,
    });
  }
  if (tp5h !== null && tp5h <= 0.5 && (tpWk === null || tpWk > 0.5)) {
    const winKey = masterQuota.thirdParty.fiveHourResetAt || Math.floor(now / (5 * 3_600_000));
    const cd = fmtShortCountdownZh(masterQuota.thirdParty.fiveHourResetAt, now);
    await sendDedupedAlert({
      db,
      alertKey: `master:quota:3p-5h:${winKey}`,
      kind: 'master.quota.limited',
      title: `[${settings.boardTitle}] 主号 Claude 5h 额度已触发限速`,
      message: `主号${tierTag} Claude 5h 额度已耗尽（${tp5h}%），周额度剩余 ${tpWk ?? '—'}%${cd ? `，${cd}` : ''}。`,
      settings,
      payload: { scope: 'master', pool: '3p-5h', remainingPct: tp5h, weeklyRemainingPct: tpWk },
      now,
      fetchFn,
    });
  }
}

// Only emit a family reconciliation alert when a quota drop has zero matching
// reported usage; ordinary coverage lag is handled gently while keeping estimates visible.
async function reportQuotaChange({ db, board, prevMasterQuota, settings, now, fetchFn }) {
  const unattributed = (board.summary.quotaWindows || []).filter(
    (w) => w.status === 'pending' && (w.reason === 'no-matching-usage' || (w.pool.endsWith('weekly') && !w.tokens && !w.steps)),
  );
  let alerted = false;
  for (const w of unattributed) {
    const previous = prevMasterQuota?.[w.pool.startsWith('gemini') ? 'gemini' : 'thirdParty'];
    if (!(w.dropPct > 0) || previous?.[w.pool.endsWith('weekly') ? 'weeklyPct' : 'fiveHourPct'] !== w.previousPct) continue;
    alerted = true;
    const label = (w.pool.startsWith('gemini') ? 'Gemini' : 'Claude') + (w.pool.endsWith('weekly') ? ' 周额度' : ' 5 小时额度');
    const reason = w.reason === 'coverage' ? `${w.coveredMembers}/${w.memberCount} 名成员的设备已同步至此次额度观测时间` : '该时段尚无同模型池的用量记录';
    const summary = `家庭待核对 · ${label}从 ${w.previousPct}% 降至 ${w.remainingPct}%（减少 ${w.dropPct} 个百分点）。${reason}。`;
    const device = `pool:${w.pool}`;
    const id = `pending:${w.pool}:${w.observedAt}`;
    await db.run(`INSERT OR IGNORE INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at)
                  VALUES (?, '__family__', '共享订阅池', ?, 'quota.unattributed', 'info', ?, ?)`, [id, device, summary, now]);
    await sendDedupedAlert({ db, alertKey: `quota:pending:${w.pool}:${w.resetAt || w.observedAt}:${Math.floor(w.remainingPct / 10)}`,
      kind: 'quota.unattributed', title: `[${settings.boardTitle}] 家庭额度待核对`, message: summary, settings,
      payload: { pool: w.pool, previousPct: w.previousPct, remainingPct: w.remainingPct, dropPct: w.dropPct }, now, fetchFn });
  }
  if (!alerted) {
    await maybeDetectUnattributedQuotaDrop({ db, prevMasterQuota, nextMasterQuota: board.masterSubscriptionQuota, settings, now, fetchFn });
  }
}

async function maybeDetectUnattributedQuotaDrop({ db, prevMasterQuota, nextMasterQuota, settings, now, fetchFn }) {
  if (!nextMasterQuota?.configured) return;
  if (nextMasterQuota.source === 'manual') return;
  const prevObs = Number(prevMasterQuota?.observedAt || prevMasterQuota?.updatedAt || 0);
  const prevUpd = Number(prevMasterQuota?.updatedAt || prevMasterQuota?.observedAt || 0);
  const nextObs = Number(nextMasterQuota.observedAt || nextMasterQuota.updatedAt || 0);

  const pools = [
    { key: 'gemini', labelZh: 'Gemini 周额度', prev: prevMasterQuota?.gemini, next: nextMasterQuota.gemini },
    { key: 'thirdParty', labelZh: 'Claude 周额度', prev: prevMasterQuota?.thirdParty, next: nextMasterQuota.thirdParty },
  ];

  const activeMembers = (await db.all(
    'SELECT id, name, role, last_seen_at, expected_email_hash, last_account_status FROM members WHERE active = 1',
  )) || [];
  const activeIdSet = new Set(activeMembers.map((m) => m.id));
  const DAY_MS = 24 * 3_600_000;

  const recordSuspectAttribution = async ({ poolKey, poolLabelZh, windowStart, reportedByMember, summaryMode, dropDesc }) => {
    const reportedEntries = [];
    const offlineSuspects = [];
    const mismatchSuspects = [];
    const ghostOnlineSuspects = [];

    for (const m of activeMembers) {
      const repUsd = roundUsd(reportedByMember.get(m.id) || 0);
      if (repUsd >= 0.05) {
        reportedEntries.push({ member: m, usd: repUsd });
        continue;
      }
      const lastSeen = Number(m.last_seen_at) || 0;
      const isMismatch = Boolean(m.expected_email_hash && m.last_account_status === 'mismatch');
      if (isMismatch) {
        mismatchSuspects.push(m);
      } else if (!lastSeen || lastSeen < windowStart) {
        offlineSuspects.push(m);
      } else {
        ghostOnlineSuspects.push(m);
      }
    }

    const suspectParts = [];
    if (mismatchSuspects.length) suspectParts.push(`切号暂停(mismatch)：${mismatchSuspects.map((m) => m.name).join(', ')}`);
    if (ghostOnlineSuspects.length) suspectParts.push(`在线但0上报：${ghostOnlineSuspects.map((m) => m.name).join(', ')}`);
    if (offlineSuspects.length) suspectParts.push(`期间未同步：${offlineSuspects.map((m) => m.name).join(', ')}`);
    if (reportedEntries.length) {
      suspectParts.push(`已上报：${reportedEntries.map((r) => `${r.member.name}($${r.usd.toFixed(2)})`).join(', ')}`);
    }
    const suspectNote = suspectParts.length ? `（${suspectParts.join('；')}）` : '（全员均无新增用量上报）';

    // Narrow down high-confidence individual suspects to flag directly on their member row
    const nonReportingAll = [...mismatchSuspects, ...ghostOnlineSuspects, ...offlineSuspects];
    const directSuspects = [];
    if (nonReportingAll.length === 1) {
      directSuspects.push({
        member: nonReportingAll[0],
        reason: mismatchSuspects.length
          ? '期间处于非家庭号(mismatch)暂停状态'
          : ghostOnlineSuspects.length
            ? '期间在线有心跳但上报 $0'
            : '期间未同步任何数据',
      });
    } else {
      // Flag members actively syncing while claiming `mismatch` during the drop window
      for (const m of mismatchSuspects) {
        if (Number(m.last_seen_at || 0) >= windowStart) {
          directSuspects.push({ member: m, reason: '在共享额度下降期间活跃在线且处于切号暂停(mismatch)状态' });
        }
      }
    }

    for (const ds of directSuspects.slice(0, 2)) {
      const recentMemberEv = await db.get(
        `SELECT id FROM integrity_events WHERE member_id = ? AND kind = 'ghost.online' AND detected_at >= ? LIMIT 1`,
        [ds.member.id, now - 6 * 3_600_000],
      );
      if (!recentMemberEv) {
        const mSummary = `${ds.member.name} ${ds.reason}，同期共享${poolLabelZh}${dropDesc}且全组上报不足以覆盖。请确认该成员是否关闭了同步、切换了账号或使用了未安装 agy-family 的设备。`;
        await db.run(
          'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [randomId('int'), ds.member.id, ds.member.name, `pool:${poolKey}`, 'ghost.online', 'warn', mSummary.slice(0, 400), now],
        );
      }
    }

    const memberStates = [
      ...mismatchSuspects.map((m) => ({ id: m.id, name: m.name, state: 'mismatch', usd: 0 })),
      ...ghostOnlineSuspects.map((m) => ({ id: m.id, name: m.name, state: 'ghost', usd: 0 })),
      ...offlineSuspects.map((m) => ({ id: m.id, name: m.name, state: 'offline', usd: 0 })),
      ...reportedEntries.map((r) => ({ id: r.member.id, name: r.member.name, state: 'reported', usd: r.usd })),
    ];

    return {
      suspectNote,
      offlineNames: offlineSuspects.map((m) => m.name),
      mismatchNames: mismatchSuspects.map((m) => m.name),
      ghostOnlineNames: ghostOnlineSuspects.map((m) => m.name),
      reportedNames: reportedEntries.map((r) => r.member.name),
      memberStates,
      summaryMode,
    };
  };

  const recordDropSnapshot = async ({ poolKey, mode, dropPct, remainingPct, reportedUsd, memberStates }) => {
    try {
      const dedupMs = mode === 'cycle' ? 6 * 3_600_000 : 30 * 60_000;
      const recentSnap = await db.get(
        'SELECT id FROM quota_drop_snapshots WHERE pool = ? AND mode = ? AND detected_at >= ? LIMIT 1',
        [poolKey, mode, now - dedupMs],
      );
      if (recentSnap) return;
      await db.run(
        'INSERT INTO quota_drop_snapshots (id, pool, mode, drop_pct, remaining_pct, reported_usd, member_states_json, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
          randomId('drop'),
          poolKey,
          mode,
          Math.round(Number(dropPct || 0) * 10) / 10,
          Math.round(Number(remainingPct || 0) * 10) / 10,
          roundUsd(reportedUsd || 0),
          JSON.stringify(memberStates || []),
          now,
        ],
      );
      // Opportunistically prune snapshots older than 90 days to keep D1 footprint tiny.
      await db.run('DELETE FROM quota_drop_snapshots WHERE detected_at < ?', [now - 90 * DAY_MS]);
    } catch {
      // Ignore if migration 0012 has not yet been applied on an older DB.
    }
  };

  for (const p of pools) {
    const nextPctRaw = p.next?.weeklyPct;
    if (nextPctRaw === null || nextPctRaw === undefined) continue;
    const nextPct = Number(nextPctRaw);
    const nextResetAt = p.next?.weeklyResetAt ? Number(p.next.weeklyResetAt) : null;
    const prevPctRaw = p.prev?.weeklyPct;
    const prevResetAt = p.prev?.weeklyResetAt ? Number(p.prev.weeklyResetAt) : null;

    let alertedPoolThisCall = false;

    // Check A: Acute pool-specific drop between consecutive snapshots (>= 8% drop with zero pool usage,
    // or >= 15% drop with severe under-reporting even if another member synced a tiny amount).
    if (
      prevMasterQuota?.configured &&
      prevObs &&
      nextObs > prevObs &&
      prevPctRaw !== null &&
      prevPctRaw !== undefined
    ) {
      const prevPct = Number(prevPctRaw);
      const dropPct = Math.round((prevPct - nextPct) * 10) / 10;
      const sameCycle =
        (prevResetAt && nextResetAt && Math.abs(prevResetAt - nextResetAt) <= 15 * 60_000) ||
        (prevPct >= 99.5 && !prevResetAt && nextResetAt && nextResetAt > now);

      if (dropPct >= 8 && sameCycle) {
        const windowStart = Math.min(prevObs, prevUpd || prevObs);
        const recentRows =
          (await db.all(
            'SELECT member_id, model, input_tokens, output_tokens, cache_read_tokens, est_usd FROM usage_buckets WHERE updated_at > ? AND updated_at != ? AND bucket_hour_ms >= ?',
            [windowStart, prevUpd || prevObs, windowStart - 2 * 3_600_000],
          )) || [];
        const reportedByMember = new Map();
        let poolWindowUsd = 0;
        for (const r of recentRows) {
          if (!activeIdSet.has(r.member_id)) continue;
          if (classifyQuotaPoolForModel(r.model) !== p.key) continue;
          const usd = computeBucketUsdServer(r, settings);
          poolWindowUsd += usd;
          reportedByMember.set(r.member_id, (reportedByMember.get(r.member_id) || 0) + usd);
        }
        poolWindowUsd = roundUsd(poolWindowUsd);
        const minExplainUsd = dropPct >= 15 ? Math.max(0.5, dropPct * 0.08) : 0.05;

        if (poolWindowUsd < minExplainUsd) {
          alertedPoolThisCall = true;
          const resetKey = nextResetAt || prevResetAt || Math.floor(now / DAY_MS);
          const attr = await recordSuspectAttribution({
            poolKey: p.key,
            poolLabelZh: p.labelZh,
            windowStart,
            reportedByMember,
            summaryMode: 'acute',
            dropDesc: `从 ${prevPct}% 骤降至 ${nextPct}%（-${dropPct}%）`,
          });
          await recordDropSnapshot({
            poolKey: p.key,
            mode: 'acute',
            dropPct,
            remainingPct: nextPct,
            reportedUsd: poolWindowUsd,
            memberStates: attr.memberStates,
          });
          const poolDeviceId = `pool:${p.key}`;
          const recentEv = await db.get(
            `SELECT id FROM integrity_events WHERE member_id = '__family__' AND device_id = ? AND kind = 'quota.unattributed' AND detected_at >= ? LIMIT 1`,
            [poolDeviceId, now - 60 * 60_000],
          );
          const repDesc =
            poolWindowUsd > 0
              ? `但同期该模型池全组仅上报 $${poolWindowUsd.toFixed(2)}`
              : '但同期未收到该模型池的新增用量记录';
          const summary = `共享${p.labelZh}从 ${prevPct}% 骤降至 ${nextPct}%（减少了 ${dropPct}%），${repDesc}${attr.suspectNote}。可能原因：有成员未开同步、切错账号或在未装同步端的设备上消耗了额度。`;
          if (!recentEv) {
            await db.run(
              'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
              [randomId('int'), '__family__', '共享订阅池', poolDeviceId, 'quota.unattributed', dropPct >= 20 ? 'high' : 'warn', summary.slice(0, 400), now],
            );
          }
          const bucketBand = Math.floor(nextPct / 10);
          await sendDedupedAlert({
            db,
            alertKey: `quota:unattributed:${p.key}:${resetKey}:${bucketBand}`,
            kind: 'quota.unattributed',
            title: `[${settings.boardTitle}] 检测到未归因订阅额度消耗`,
            message: summary,
            settings,
            payload: {
              pool: p.key,
              prevPct,
              nextPct,
              dropPct,
              poolWindowUsd,
              offlineMembers: attr.offlineNames,
              mismatchMembers: attr.mismatchNames,
              ghostOnlineMembers: attr.ghostOnlineNames,
            },
            now,
            fetchFn,
          });
        }
      }
    }

    // Check B: Cycle-level gradual drain ("温水煮青蛙" — catches repeated 2%~5% unattributed consumption)
    const sameCycleForGradual =
      prevMasterQuota?.configured &&
      prevPctRaw !== null &&
      prevPctRaw !== undefined &&
      Number(prevPctRaw) > nextPct &&
      ((prevResetAt && nextResetAt && Math.abs(prevResetAt - nextResetAt) <= 15 * 60_000) ||
        (Number(prevPctRaw) >= 99.5 && !prevResetAt && nextResetAt && nextResetAt > now));
    if (!alertedPoolThisCall && sameCycleForGradual && nextResetAt && nextResetAt > now) {
      const consumedPct = Math.round(Math.max(0, 100 - nextPct) * 10) / 10;
      if (consumedPct >= 20) {
        const cycleStartMs = nextResetAt - 7 * DAY_MS;
        const cycleRows =
          (await db.all(
            'SELECT member_id, model, input_tokens, output_tokens, cache_read_tokens, est_usd FROM usage_buckets WHERE bucket_hour_ms >= ? AND bucket_hour_ms <= ?',
            [cycleStartMs, now + 3_600_000],
          )) || [];
        const reportedByMember = new Map();
        let cyclePoolUsd = 0;
        for (const r of cycleRows) {
          if (!activeIdSet.has(r.member_id)) continue;
          if (classifyQuotaPoolForModel(r.model) !== p.key) continue;
          const usd = computeBucketUsdServer(r, settings);
          cyclePoolUsd += usd;
          reportedByMember.set(r.member_id, (reportedByMember.get(r.member_id) || 0) + usd);
        }
        cyclePoolUsd = roundUsd(cyclePoolUsd);
        const minCycleUsd = Math.max(1.0, consumedPct * 0.06);

        if (cyclePoolUsd < minCycleUsd) {
          const poolDeviceId = `pool:${p.key}:cycle`;
          const recentEv = await db.get(
            `SELECT id FROM integrity_events WHERE member_id = '__family__' AND device_id = ? AND kind = 'quota.unattributed' AND detected_at >= ? LIMIT 1`,
            [poolDeviceId, now - 6 * 3_600_000],
          );
          const attr = await recordSuspectAttribution({
            poolKey: p.key,
            poolLabelZh: p.labelZh,
            windowStart: Math.max(cycleStartMs, now - 12 * 3_600_000),
            reportedByMember,
            summaryMode: 'cycle',
            dropDesc: `本轮累计已消耗 ${consumedPct}%（仅剩 ${nextPct}%）`,
          });
          await recordDropSnapshot({
            poolKey: p.key,
            mode: 'cycle',
            dropPct: consumedPct,
            remainingPct: nextPct,
            reportedUsd: cyclePoolUsd,
            memberStates: attr.memberStates,
          });
          const summary = `本轮共享${p.labelZh}已累计消耗 ${consumedPct}%（剩余 ${nextPct}%），但本周期全组该模型池累计仅上报 $${cyclePoolUsd.toFixed(2)}${attr.suspectNote}。疑似存在持续未上报或缩水上报的消耗。`;
          if (!recentEv) {
            await db.run(
              'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
              [randomId('int'), '__family__', '共享订阅池', poolDeviceId, 'quota.unattributed', consumedPct >= 40 ? 'high' : 'warn', summary.slice(0, 400), now],
            );
          }
          const band = Math.floor(consumedPct / 20);
          await sendDedupedAlert({
            db,
            alertKey: `quota:unattributed-cycle:${p.key}:${nextResetAt}:${band}`,
            kind: 'quota.unattributed',
            title: `[${settings.boardTitle}] 本轮共享额度存在持续未归因缺口`,
            message: summary,
            settings,
            payload: {
              pool: p.key,
              consumedPct,
              remainingPct: nextPct,
              cyclePoolUsd,
              offlineMembers: attr.offlineNames,
              mismatchMembers: attr.mismatchNames,
              ghostOnlineMembers: attr.ghostOnlineNames,
            },
            now,
            fetchFn,
          });
        }
      }
    }
  }
}

async function maybeAlertQuotaOutliers({ db, outliers, triggeringMember, settings, now, fetchFn }) {
  if (!Array.isArray(outliers) || outliers.length === 0 || !triggeringMember) return;
  const mine = outliers.filter((o) => o && o.memberId === triggeringMember.id);
  if (mine.length === 0) return;

  const poolNames = {
    'gemini-5h': 'Gemini 5h 额度',
    'gemini-weekly': 'Gemini 周额度',
    '3p-5h': 'Claude 5h 额度',
    '3p-weekly': 'Claude 周额度',
  };
  const first = mine[0];
  const poolLabel = poolNames[first.poolKey] || first.poolKey || '订阅额度';
  const refLabel = first.referenceSource === 'master' ? '主号同期核验值' : '多位成员同期共识值';
  const summary = `${triggeringMember.name} 上报的${poolLabel}余量（${first.claimedPct}%）与${refLabel}（${first.referencePct}%）严重冲突，疑似本地伪造或篡改额度快照，系统已拒绝采信该异常值。`;

  const recentEv = await db.get(
    `SELECT id FROM integrity_events WHERE member_id = ? AND kind = 'quota.outlier' AND detected_at >= ? LIMIT 1`,
    [triggeringMember.id, now - 6 * 3_600_000],
  );
  if (!recentEv) {
    await db.run(
      'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [randomId('int'), triggeringMember.id, triggeringMember.name, `pool:${first.poolKey}`, 'quota.outlier', 'high', summary.slice(0, 400), now],
    );
  }
  const dayKey = getPeriodWindow('today', { now, timezoneOffsetMin: settings.timezoneOffsetMin }).dateKey;
  await sendDedupedAlert({
    db,
    alertKey: `integrity:quota-outlier:${triggeringMember.id}:${first.poolKey}:${dayKey}`,
    kind: 'integrity.quota_outlier',
    title: `[${settings.boardTitle}] 拦截到异常订阅额度上报`,
    message: summary,
    settings,
    payload: { memberId: triggeringMember.id, memberName: triggeringMember.name, outlier: first },
    now,
    fetchFn,
  });
}

async function maybeAlertMemberQuotaThresholds({
  db,
  todayBoard,
  targetMembers,
  settings,
  dateKey,
  weekKey,
  now,
  fetchFn,
}) {
  const isSubQuotaMode = todayBoard.summary.quotaMode === 'subscription';
  for (const tm of targetMembers || []) {
    if (!tm || (tm.quotaStatus !== 'over' && tm.quotaStatus !== 'warn')) continue;
    // Hold back subscription over-quota push alerts until active members' devices catch up.
    if (isSubQuotaMode && tm.quotaProvisional) continue;
    if (!(isSubQuotaMode || Number(settings.poolTotalCredits) > 0 || !tm.isAutoQuota)) continue;
    const isOver = tm.quotaStatus === 'over';
    let modeLabel = `组内实际占比 ${tm.sharePct}%（分配份额 ${tm.quotaPct}%，相对进度 ${tm.quotaUsedPct}%）`;
    let alertKey = `quota:today:${tm.id}:${dateKey}:${tm.quotaStatus}`;
    let alertPrefix = '今日';
    const overDiff = Math.round(Math.max(0, Number(tm.poolUsedPct || 0) - Number(tm.quotaPct || 0)) * 10) / 10;
    const overMult = Number(tm.quotaPct) > 0 ? Math.round((Number(tm.poolUsedPct || 0) / Number(tm.quotaPct)) * 10) / 10 : 0;
    const poolProgressNote = overDiff > 0
      ? `已消耗总池 ${tm.poolUsedPct}% / 限额 ${tm.quotaPct}%（超额 +${overDiff}%，${overMult >= 1.5 ? `达限额 ${overMult} 倍` : `达个人限额 ${tm.quotaUsedPct}%`}）`
      : `已消耗总池 ${tm.poolUsedPct}% / 限额 ${tm.quotaPct}%（达个人限额 ${tm.quotaUsedPct}%）`;
    if (todayBoard.summary.quotaMode === 'pool') {
      modeLabel = poolProgressNote;
    } else if (isSubQuotaMode) {
      const limPool = tm.limitingQuotaPool || 'gemini';
      const poolLabel = limPool === 'thirdParty' ? 'Claude 周额度' : 'Gemini 周额度';
      const poolResetAt = todayBoard.summary.subscriptionPools?.[limPool]?.resetAt || weekKey;
      alertKey = `quota:sub:${limPool}:${tm.id}:${poolResetAt}:${tm.quotaStatus}`;
      alertPrefix = `本轮${poolLabel}`;
      modeLabel = poolProgressNote;
    }
    await sendDedupedAlert({
      db,
      alertKey,
      kind: isSubQuotaMode ? `quota.subscription.${tm.quotaStatus}` : `quota.today.${tm.quotaStatus}`,
      title: `[${settings.boardTitle}] 家庭成员配额比例${isOver ? '超出' : '预警'}`,
      message: `${tm.name} ${alertPrefix}${modeLabel}`,
      settings,
      payload: { memberName: tm.name, quotaMode: todayBoard.summary.quotaMode, ...tm },
      now,
      fetchFn,
    });
  }
}

async function readJsonBody(request, maxBytes = 512 * 1024) {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new HttpError(413, 'Request payload too large.');
    }
  }
  let text = '';
  if (request.body && typeof request.body.getReader === 'function') {
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new HttpError(413, 'Request payload too large.');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock?.();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    text = new TextDecoder().decode(merged);
  } else {
    text = await request.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new HttpError(413, 'Request payload too large.');
    }
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Malformed JSON body.');
  }
}

function extractBearer(request) {
  const auth = request.headers.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}

function inferPublicOrigin(request, configBaseUrl) {
  if (configBaseUrl) return String(configBaseUrl).replace(/\/+$/, '');
  const u = new URL(request.url);
  return `${u.protocol}//${u.host}`;
}

async function runBatchedWrites(db, statements) {
  if (!statements.length) return;
  if (typeof db.batch === 'function') {
    for (let i = 0; i < statements.length; i += BATCH_CHUNK_SIZE) {
      await db.batch(statements.slice(i, i + BATCH_CHUNK_SIZE));
    }
    return;
  }
  for (const s of statements) {
    await db.run(s.sql, s.params);
  }
}

// Monotonic High-Water Mark upsert: previously reported tokens/steps/USD for a given
// (member, device, hour, source, model) can NEVER be rolled back downward by deleting
// or tampering with local conversation DBs.
const UPSERT_BUCKET_SQL = `INSERT INTO usage_buckets
  (member_id, device_id, bucket_hour_ms, source, model, input_tokens, output_tokens, cache_read_tokens, thinking_tokens, steps, est_usd, updated_at)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
 ON CONFLICT (member_id, device_id, bucket_hour_ms, source, model)
 DO UPDATE SET
   input_tokens = MAX(usage_buckets.input_tokens, excluded.input_tokens),
   output_tokens = MAX(usage_buckets.output_tokens, excluded.output_tokens),
   cache_read_tokens = MAX(usage_buckets.cache_read_tokens, excluded.cache_read_tokens),
   thinking_tokens = MAX(usage_buckets.thinking_tokens, excluded.thinking_tokens),
   steps = MAX(usage_buckets.steps, excluded.steps),
   est_usd = MAX(usage_buckets.est_usd, excluded.est_usd),
   updated_at = excluded.updated_at
 WHERE
   excluded.input_tokens > usage_buckets.input_tokens OR
   excluded.output_tokens > usage_buckets.output_tokens OR
   excluded.cache_read_tokens > usage_buckets.cache_read_tokens OR
   excluded.thinking_tokens > usage_buckets.thinking_tokens OR
   excluded.steps > usage_buckets.steps`;

const UPSERT_ODOMETER_SQL = `INSERT INTO device_odometers
  (member_id, device_id, max_db_files, max_all_time_steps, max_all_time_tokens, last_db_files, last_all_time_steps, last_all_time_tokens, last_nonzero_at, session_watermarks_json, updated_at)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
 ON CONFLICT (member_id, device_id)
 DO UPDATE SET
   max_db_files = MAX(device_odometers.max_db_files, excluded.max_db_files),
   max_all_time_steps = MAX(device_odometers.max_all_time_steps, excluded.max_all_time_steps),
   max_all_time_tokens = MAX(device_odometers.max_all_time_tokens, excluded.max_all_time_tokens),
   last_db_files = excluded.last_db_files,
   last_all_time_steps = excluded.last_all_time_steps,
   last_all_time_tokens = excluded.last_all_time_tokens,
   last_nonzero_at = COALESCE(excluded.last_nonzero_at, device_odometers.last_nonzero_at),
   session_watermarks_json = COALESCE(excluded.session_watermarks_json, device_odometers.session_watermarks_json),
   updated_at = excluded.updated_at`;

export function createApp({
  db,
  adminKey = '',
  publicBaseUrl = '',
  envDefaults = {},
  runtime = 'node',
  fetchFn = globalThis.fetch,
  nowFn = () => Date.now(),
  autoMigrate = true,
  authRateLimit = { maxFailures: 5, windowMs: 120_000, lockMs: 60_000 },
} = {}) {
  let migrated = false;
  const adminKeyHashPromise = adminKey ? sha256Hex(adminKey) : Promise.resolve('');
  async function checkRateLimit(scope, ip, now) {
    if (!authRateLimit || !authRateLimit.maxFailures) return null;
    const row = await db.get('SELECT failures, last_failure_at FROM auth_failures WHERE bucket = ?', [await sha256Hex(`${scope}:${ip}`)]);
    if (!row || row.failures < authRateLimit.maxFailures) return null;
    const remaining = row.last_failure_at + authRateLimit.lockMs - now;
    return remaining > 0 ? { retrySec: Math.ceil(remaining / 1000) } : null;
  }

  async function recordAuthFailure(scope, ip, now) {
    if (!authRateLimit || !authRateLimit.maxFailures) return;
    await runBatchedWrites(db, [
      { sql: 'DELETE FROM auth_failures WHERE last_failure_at < ?', params: [now - Math.max(authRateLimit.windowMs, authRateLimit.lockMs)] },
      {
        sql: `INSERT INTO auth_failures (bucket, failures, last_failure_at) VALUES (?, 1, ?)
              ON CONFLICT (bucket) DO UPDATE SET
                failures = CASE WHEN last_failure_at >= ? THEN failures + 1 ELSE 1 END,
                last_failure_at = MAX(last_failure_at, excluded.last_failure_at)`,
        params: [await sha256Hex(`${scope}:${ip}`), now, now - authRateLimit.windowMs],
      },
    ]);
  }

  async function clearAuthFailure(scope, ip) {
    if (!authRateLimit || !authRateLimit.maxFailures) return;
    await db.run('DELETE FROM auth_failures WHERE bucket = ?', [await sha256Hex(`${scope}:${ip}`)]);
  }

  async function initIfNeeded() {
    if (autoMigrate && !migrated) {
      await ensureSchema(db);
      migrated = true;
    }
  }

  async function resolveCallerAuth(request, now, { skipHeaderAuth = false } = {}) {
    // 1. Check HttpOnly browser session cookie (`agf_session`)
    const rawCookie = parseCookieValue(request, SESSION_COOKIE_NAME);
    if (rawCookie && SESSION_TOKEN_RE.test(rawCookie)) {
      try {
        const sHash = await sha256Hex(rawCookie);
        const sess = await db.get(
          'SELECT session_hash, member_id, token_hash_snapshot, scope, expires_at FROM web_sessions WHERE session_hash = ? AND expires_at > ?',
          [sHash, now],
        );
        if (sess) {
          const snap = parseSessionSnapshot(sess.token_hash_snapshot);
          const isAdminScope = sess.scope === 'admin';
          if (isAdminScope) {
            const currentAdminHash = await adminKeyHashPromise;
            const adminValid = Boolean(
              currentAdminHash && snap.adminKeyHash && (await timingSafeEqualStr(snap.adminKeyHash, currentAdminHash)),
            );
            if (!adminValid) {
              await db.run('DELETE FROM web_sessions WHERE session_hash = ?', [sHash]).catch(() => {});
            } else if (sess.member_id) {
              const mem = await db.get('SELECT id, name, role, token_hash, active FROM members WHERE id = ?', [sess.member_id]);
              if (!mem || !mem.active || (snap.memberTokenHash && mem.token_hash !== snap.memberTokenHash)) {
                await db.run('DELETE FROM web_sessions WHERE session_hash = ?', [sHash]).catch(() => {});
              } else {
                return {
                  authenticated: true,
                  via: 'cookie',
                  scope: 'admin',
                  isAdmin: true,
                  memberId: mem.id,
                  memberName: mem.name,
                  memberRole: mem.role,
                  sessionHash: sHash,
                };
              }
            } else {
              return {
                authenticated: true,
                via: 'cookie',
                scope: 'admin',
                isAdmin: true,
                memberId: null,
                memberName: null,
                memberRole: null,
                sessionHash: sHash,
              };
            }
          } else if (sess.member_id) {
            const mem = await db.get('SELECT id, name, role, token_hash, active FROM members WHERE id = ?', [sess.member_id]);
            if (!mem || !mem.active || (snap.memberTokenHash && mem.token_hash !== snap.memberTokenHash)) {
              await db.run('DELETE FROM web_sessions WHERE session_hash = ?', [sHash]).catch(() => {});
            } else {
              return {
                authenticated: true,
                via: 'cookie',
                scope: 'member',
                isAdmin: false,
                memberId: mem.id,
                memberName: mem.name,
                memberRole: mem.role,
                sessionHash: sHash,
              };
            }
          } else {
            // Unbound non-admin session with no member_id should never exist; clean it up.
            await db.run('DELETE FROM web_sessions WHERE session_hash = ?', [sHash]).catch(() => {});
          }
        }
      } catch {
        // Table may not exist yet during partial migration; fall through cleanly.
      }
    }

    if (!skipHeaderAuth) {
      const ip = extractClientIp(request);

      // 2. Check Admin Key header (rate-limited to stop brute force on /api/auth/me & board routes)
      const xAdmin = request.headers.get('x-admin-key') || '';
      if (xAdmin) {
        const blocked = await checkRateLimit('admin', ip, now);
        if (blocked) {
          return {
            authenticated: false,
            rateLimited: true,
            retrySec: blocked.retrySec,
            via: 'none',
            scope: 'none',
            isAdmin: false,
            memberId: null,
            memberName: null,
            memberRole: null,
          };
        }
        if (adminKey && (await timingSafeEqualStr(xAdmin, adminKey))) {
          await clearAuthFailure('admin', ip);
          return {
            authenticated: true,
            via: 'admin-key',
            scope: 'admin',
            isAdmin: true,
            memberId: null,
            memberName: null,
            memberRole: null,
          };
        }
        await recordAuthFailure('admin', ip, now);
      }

      // 3. Check Authorization: Bearer <token> (admin key OR active member token, rate-limited)
      const bearer = extractBearer(request);
      if (bearer) {
        const blocked = await checkRateLimit('bearer', ip, now);
        if (blocked) {
          return {
            authenticated: false,
            rateLimited: true,
            retrySec: blocked.retrySec,
            via: 'none',
            scope: 'none',
            isAdmin: false,
            memberId: null,
            memberName: null,
            memberRole: null,
          };
        }
        if (adminKey && (await timingSafeEqualStr(bearer, adminKey))) {
          await clearAuthFailure('bearer', ip);
          return {
            authenticated: true,
            via: 'admin-key',
            scope: 'admin',
            isAdmin: true,
            memberId: null,
            memberName: null,
            memberRole: null,
          };
        }
        const mHash = await sha256Hex(bearer);
        const mem = await db.get('SELECT id, name, role, expected_email_hash FROM members WHERE token_hash = ? AND active = 1', [mHash]);
        if (mem) {
          await clearAuthFailure('bearer', ip);
          return {
            authenticated: true,
            via: 'member-token',
            scope: 'member',
            isAdmin: false,
            memberId: mem.id,
            memberName: mem.name,
            memberRole: mem.role,
            expectedEmailHash: mem.expected_email_hash || null,
          };
        }
        await recordAuthFailure('bearer', ip, now);
      }
    }

    return {
      authenticated: false,
      via: 'none',
      scope: 'none',
      isAdmin: false,
      memberId: null,
      memberName: null,
      memberRole: null,
    };
  }

  function hasValidCsrfGuard(request, url) {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return true;
    if ((request.headers.get('x-requested-with') || '').toLowerCase() === 'agy-family') return true;
    const origin = request.headers.get('origin') || '';
    const expectedOrigin = inferPublicOrigin(request, publicBaseUrl);
    if (origin && (origin === url.origin || origin === expectedOrigin)) {
      const ct = (request.headers.get('content-type') || '').toLowerCase();
      if (!ct || ct.includes('application/json')) return true;
    }
    return false;
  }

  async function requireAdmin(request, now, url = null, { allowCookie = true } = {}) {
    if (!adminKey) {
      return adminJsonRes(
        {
          error:
            'Server has no AGY_FAMILY_ADMIN_KEY configured. Set it in Cloudflare Worker Settings -> Variables and Secrets (or .env in Docker).',
        },
        503,
      );
    }
    const ip = extractClientIp(request);
    const blocked = await checkRateLimit('admin', ip, now);
    if (blocked) {
      return adminJsonRes(
        { error: `Too many failed admin login attempts. Retry in ${blocked.retrySec}s.` },
        429,
        { 'Retry-After': String(blocked.retrySec) },
      );
    }
    const provided = request.headers.get('x-admin-key') || extractBearer(request);
    if (provided) {
      const ok = await timingSafeEqualStr(provided, adminKey);
      if (ok) {
        await clearAuthFailure('admin', ip);
        return null;
      }
      await recordAuthFailure('admin', ip, now);
      return adminJsonRes({ error: 'Invalid admin key.' }, 401);
    }

    // Passwordless admin access via HttpOnly CLI session cookie (with CSRF guard on mutations)
    if (allowCookie) {
      const caller = await resolveCallerAuth(request, now, { skipHeaderAuth: true });
      if (caller.via === 'cookie' && caller.isAdmin) {
        const reqUrl = url || new URL(request.url);
        if (!hasValidCsrfGuard(request, reqUrl)) {
          return adminJsonRes({ error: 'Cross-site request blocked.' }, 403);
        }
        await clearAuthFailure('admin', ip);
        return null;
      }
    }

    await recordAuthFailure('admin', ip, now);
    return adminJsonRes({ error: 'Invalid admin key.' }, 401);
  }

  async function requireBoardAccess(request, url, settings, now) {
    const viewer = await resolveCallerAuth(request, now);
    if (viewer.rateLimited) {
      return {
        ok: false,
        response: adminJsonRes(
          { error: `Too many failed auth attempts. Retry in ${viewer.retrySec}s.` },
          429,
          { 'Retry-After': String(viewer.retrySec) },
        ),
      };
    }
    const accessMode = settings.boardAccessMode === 'cli-only' ? 'cli-only' : 'public';
    const effectiveAuthMode = accessMode === 'cli-only' ? 'cli-only' : settings.boardViewKey ? 'view-key' : 'public';

    if (viewer.authenticated) {
      return {
        ok: true,
        viewer: {
          authenticated: true,
          via: viewer.via,
          scope: viewer.scope,
          isAdmin: viewer.isAdmin,
          memberId: viewer.memberId,
          memberName: viewer.memberName,
          authMode: effectiveAuthMode,
        },
      };
    }

    if (accessMode === 'cli-only') {
      return {
        ok: false,
        response: adminJsonRes(
          {
            error: 'CLI authentication required. Run "agy-family open" from an enrolled device.',
            authMode: 'cli-only',
          },
          401,
        ),
      };
    }

    if (settings.boardViewKey) {
      const ip = extractClientIp(request);
      const blocked = await checkRateLimit('view', ip, now);
      if (blocked) {
        return {
          ok: false,
          response: jsonRes(
            { error: `Too many failed view-key attempts. Retry in ${blocked.retrySec}s.`, authMode: 'view-key' },
            429,
            { 'Retry-After': String(blocked.retrySec) },
          ),
        };
      }
      const providedKey = request.headers.get('x-view-key') || url.searchParams.get('key') || '';
      const ok = await timingSafeEqualStr(providedKey, settings.boardViewKey);
      if (!ok) {
        await recordAuthFailure('view', ip, now);
        return { ok: false, response: jsonRes({ error: 'View key required.', authMode: 'view-key' }, 401) };
      }
      await clearAuthFailure('view', ip);
    }

    return {
      ok: true,
      viewer: {
        authenticated: false,
        via: 'none',
        scope: 'none',
        isAdmin: false,
        memberId: null,
        memberName: null,
        authMode: effectiveAuthMode,
      },
    };
  }

  return async function fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const reqIsHttps = isHttpsRequest(request, url, publicBaseUrl);
    const withTransportHeaders = (res) => {
      if (reqIsHttps && res && res.headers && !res.headers.has('Strict-Transport-Security')) {
        try {
          res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        } catch {
          // Ignore immutable header sets on synthetic responses.
        }
      }
      return res;
    };

    if (request.method === 'OPTIONS') {
      if (path.startsWith('/api/admin/') || path.startsWith('/api/auth/')) {
        return withTransportHeaders(new Response(null, { status: 204 }));
      }
      return withTransportHeaders(jsonRes({ ok: true }, 204));
    }

    await initIfNeeded();
    const now = nowFn();

    const handleRequest = async () => {
      // Health check
      if (request.method === 'GET' && path === '/health') {
        return jsonRes({ ok: true, version: SERVER_VERSION, runtime, time: now });
      }

      // Favicon (SVG icon served at both /favicon.svg and /favicon.ico)
      if (request.method === 'GET' && (path === '/favicon.svg' || path === '/favicon.ico')) {
        return new Response(FAVICON_SVG, {
          status: 200,
          headers: {
            'Content-Type': 'image/svg+xml; charset=utf-8',
            'Cache-Control': 'public, max-age=86400',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      // One-time CLI login ticket redemption -> HttpOnly session cookie -> redirect to clean /
      if (request.method === 'GET' && path === '/auth/enter') {
        const ip = extractClientIp(request);
        const blocked = await checkRateLimit('enter', ip, now);
        if (blocked) {
          return new Response(
            renderTicketErrorHtml('尝试次数过多', `登录票据验证失败次数过多，请在 ${blocked.retrySec} 秒后重试。`),
            {
              status: 429,
              headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                'Referrer-Policy': 'no-referrer',
                'X-Content-Type-Options': 'nosniff',
                'X-Frame-Options': 'DENY',
                'Retry-After': String(blocked.retrySec),
              },
            },
          );
        }
        const rawTicket = (url.searchParams.get('t') || '').trim();
        if (!rawTicket) {
          return htmlRes(
            renderTicketErrorHtml('登录票据缺失', '请在终端运行下方命令重新免密打开家庭组看板：'),
            400,
          );
        }
        if (!TICKET_TOKEN_RE.test(rawTicket)) {
          await recordAuthFailure('enter', ip, now);
          return htmlRes(
            renderTicketErrorHtml('登录票据格式无效', '一次性登录链接格式无效，请在终端重新执行：'),
            401,
          );
        }
        const tHash = await sha256Hex(rawTicket);
        const ticketRow = await db.get(
          `DELETE FROM web_tickets WHERE ticket_hash = ? AND expires_at > ?
           RETURNING member_id, scope, (SELECT token_hash FROM members WHERE id = web_tickets.member_id AND active = 1) AS token_hash_snapshot`,
          [tHash, now],
        );
        // Expired tickets are pruned when minting the next ticket.
        if (!ticketRow) {
          await recordAuthFailure('enter', ip, now);
          return htmlRes(
            renderTicketErrorHtml('登录票据已失效或已使用', '一次性登录链接仅限单次使用（60 秒有效）。请在终端重新执行：'),
            401,
          );
        }
        await clearAuthFailure('enter', ip);

        if (ticketRow.member_id && !ticketRow.token_hash_snapshot) {
          return htmlRes(
            renderTicketErrorHtml('成员权限已失效', '该家庭组成员已被停用或移除，无法登录看板。'),
            403,
          );
        }

        const nextScope = ticketRow.scope === 'admin' ? 'admin' : 'member';
        const currentAdminHash = nextScope === 'admin' ? await adminKeyHashPromise : null;
        if (nextScope === 'admin' && !currentAdminHash) {
          return htmlRes(
            renderTicketErrorHtml('管理权限未配置', '服务端未配置 AGY_FAMILY_ADMIN_KEY，无法签发管理员会话。'),
            503,
          );
        }
        const snapshot = encodeSessionSnapshot({
          memberTokenHash: ticketRow.token_hash_snapshot || null,
          adminKeyHash: currentAdminHash,
          scope: nextScope,
        });

        const rawSession = randomToken('ags', 24);
        const sessionHash = await sha256Hex(rawSession);
        await runBatchedWrites(db, [
          { sql: 'DELETE FROM web_sessions WHERE expires_at <= ?', params: [now] },
          {
            sql: 'INSERT INTO web_sessions (session_hash, member_id, token_hash_snapshot, scope, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            params: [
              sessionHash,
              ticketRow.member_id || null,
              snapshot,
              nextScope,
              now + SESSION_TTL_MS,
              now,
              now,
            ],
          },
        ]);

        return new Response(null, {
          status: 302,
          headers: {
            Location: '/',
            'Set-Cookie': buildSessionCookie(rawSession, request, url, SESSION_TTL_SEC, publicBaseUrl),
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      // Mint one-time CLI login ticket (authenticated BEFORE body parsing)
      if (request.method === 'POST' && path === '/api/auth/ticket') {
        const ip = extractClientIp(request);
        const blocked = await checkRateLimit('ticket', ip, now);
        if (blocked) {
          return adminJsonRes(
            { error: `Too many failed auth attempts. Retry in ${blocked.retrySec}s.` },
            429,
            { 'Retry-After': String(blocked.retrySec) },
          );
        }

        const xAdmin = request.headers.get('x-admin-key') || '';
        const bearer = extractBearer(request);
        const isAdminByHeader = Boolean(adminKey && xAdmin && (await timingSafeEqualStr(xAdmin, adminKey)));
        const isAdminByBearer = Boolean(!isAdminByHeader && adminKey && bearer && (await timingSafeEqualStr(bearer, adminKey)));
        const isAdminAuth = isAdminByHeader || isAdminByBearer;

        let memberRow = null;
        if (bearer && !isAdminByBearer) {
          const mHash = await sha256Hex(bearer);
          memberRow = await db.get('SELECT id, name, role, token_hash, active FROM members WHERE token_hash = ? AND active = 1', [mHash]);
        }

        if (!isAdminAuth && !memberRow) {
          await recordAuthFailure('ticket', ip, now);
          return adminJsonRes({ error: 'Valid member token or admin key required.' }, 401);
        }
        await clearAuthFailure('ticket', ip);

        const body = await readJsonBody(request, 4096);

        const wantReadonly = Boolean(body?.readonly);
        const scope = isAdminAuth && !wantReadonly ? 'admin' : 'member';
        const ttlSec = Math.max(30, Math.min(300, Math.round(Number(body?.ttlSec) || 60)));
        const rawTicket = randomToken('agt', 24);
        const ticketHash = await sha256Hex(rawTicket);

        await runBatchedWrites(db, [
          { sql: 'DELETE FROM web_tickets WHERE expires_at <= ?', params: [now] },
          {
            sql: 'INSERT INTO web_tickets (ticket_hash, member_id, scope, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
            params: [ticketHash, memberRow?.id || null, scope, now + ttlSec * 1000, now],
          },
        ]);

        const origin = inferPublicOrigin(request, publicBaseUrl);
        return adminJsonRes({
          ok: true,
          ticket: rawTicket,
          enterUrl: `${origin}/auth/enter?t=${encodeURIComponent(rawTicket)}`,
          scope,
          memberId: memberRow?.id || null,
          memberName: memberRow?.name || null,
          expiresInSec: ttlSec,
        });
      }

      // Emergency browser Admin Key -> HttpOnly admin session cookie (requires direct admin key, never renews via cookie)
      if (request.method === 'POST' && path === '/api/auth/admin-session') {
        const authErr = await requireAdmin(request, now, url, { allowCookie: false });
        if (authErr) return authErr;
        const currentAdminHash = await adminKeyHashPromise;
        const snapshot = encodeSessionSnapshot({ adminKeyHash: currentAdminHash, scope: 'admin' });
        const rawSession = randomToken('ags', 24);
        const sessionHash = await sha256Hex(rawSession);
        await runBatchedWrites(db, [
          { sql: 'DELETE FROM web_sessions WHERE expires_at <= ?', params: [now] },
          {
            sql: 'INSERT INTO web_sessions (session_hash, member_id, token_hash_snapshot, scope, expires_at, created_at, last_seen_at) VALUES (?, NULL, ?, ?, ?, ?, ?)',
            params: [sessionHash, snapshot, 'admin', now + SESSION_TTL_MS, now, now],
          },
        ]);
        return adminJsonRes(
          { ok: true, scope: 'admin', isAdmin: true },
          200,
          { 'Set-Cookie': buildSessionCookie(rawSession, request, url, SESSION_TTL_SEC, publicBaseUrl) },
        );
      }

      // Current web session viewer identity
      if (request.method === 'GET' && path === '/api/auth/me') {
        const settings = await loadSettings(db, envDefaults);
        const caller = await resolveCallerAuth(request, now);
        if (caller.rateLimited) {
          return adminJsonRes(
            { error: `Too many failed auth attempts. Retry in ${caller.retrySec}s.` },
            429,
            { 'Retry-After': String(caller.retrySec) },
          );
        }
        const authMode = settings.boardAccessMode === 'cli-only' ? 'cli-only' : settings.boardViewKey ? 'view-key' : 'public';
        return adminJsonRes({
          authenticated: caller.authenticated,
          authMode,
          scope: caller.scope,
          isAdmin: caller.isAdmin,
          memberId: caller.memberId,
          memberName: caller.memberName,
          ...(caller.via === 'member-token' ? { expectedEmailHash: caller.expectedEmailHash } : {}),
        });
      }

      // Logout browser session (deletes session row + clears HttpOnly cookie)
      if (request.method === 'POST' && path === '/api/auth/logout') {
        const origin = request.headers.get('origin') || '';
        const secFetchSite = (request.headers.get('sec-fetch-site') || '').toLowerCase();
        const xrw = (request.headers.get('x-requested-with') || '').toLowerCase();
        const expectedOrigin = inferPublicOrigin(request, publicBaseUrl);
        if (
          xrw !== 'agy-family' &&
          ((origin && origin !== url.origin && origin !== expectedOrigin) || secFetchSite === 'cross-site')
        ) {
          return adminJsonRes({ error: 'Cross-site request blocked.' }, 403);
        }
        const rawCookie = parseCookieValue(request, SESSION_COOKIE_NAME);
        if (rawCookie && SESSION_TOKEN_RE.test(rawCookie)) {
          const sHash = await sha256Hex(rawCookie);
          await db.run('DELETE FROM web_sessions WHERE session_hash = ?', [sHash]).catch(() => {});
        }
        return adminJsonRes(
          { ok: true },
          200,
          { 'Set-Cookie': buildSessionCookie('', request, url, 0, publicBaseUrl) },
        );
      }

      // Dashboard Shell HTML
      if (request.method === 'GET' && path === '/') {
        const settings = await loadSettings(db, envDefaults);
        return htmlRes(renderDashboardHtml({ boardTitle: settings.boardTitle }));
      }

      // Board JSON
      if (request.method === 'GET' && path === '/api/board') {
        const settings = await loadSettings(db, envDefaults);
        const access = await requireBoardAccess(request, url, settings, now);
        if (!access.ok) return access.response;
        const from = (url.searchParams.get('from') || '').trim();
        const to = (url.searchParams.get('to') || '').trim();
        const rawPeriod = url.searchParams.get('period');
        const period = ['today', 'yesterday', '7d', 'cycle', '30d', 'custom'].includes(rawPeriod)
          ? rawPeriod
          : from
            ? 'custom'
            : 'today';
        const source = ['desktop', 'cli'].includes(url.searchParams.get('source'))
          ? url.searchParams.get('source')
          : 'all';
        const board = await buildBoardPayload(db, { period, from, to, source, envDefaults, now });
        const payload = { ...board, serverVersion: SERVER_VERSION, viewer: access.viewer };
        return jsonRes(payload, 200, {}, { allowCors: settings.boardAccessMode !== 'cli-only' });
      }

      // Board CSV Settlement Export
      if (request.method === 'GET' && path === '/api/board/export.csv') {
        const settings = await loadSettings(db, envDefaults);
        const access = await requireBoardAccess(request, url, settings, now);
        if (!access.ok) return access.response;
        const from = (url.searchParams.get('from') || '').trim();
        const to = (url.searchParams.get('to') || '').trim();
        const rawPeriod = url.searchParams.get('period');
        const period = ['today', 'yesterday', '7d', 'cycle', '30d', 'custom'].includes(rawPeriod)
          ? rawPeriod
          : from
            ? 'custom'
            : 'cycle';
        const source = ['desktop', 'cli'].includes(url.searchParams.get('source'))
          ? url.searchParams.get('source')
          : 'all';
        const board = await buildBoardPayload(db, { period, from, to, source, envDefaults, now });
        const csv = buildBoardCsv(board);
        const fileTag = period === 'custom' && board.window ? `${board.window.fromDate}_${board.window.toDate}` : period;
        return new Response(csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="agy-family-${fileTag}.csv"`,
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      // Per-Member Drill-Down Detail
      const boardMemberMatch = path.match(/^\/api\/board\/member\/([^/]+)$/);
      if (request.method === 'GET' && boardMemberMatch) {
        const settings = await loadSettings(db, envDefaults);
        const access = await requireBoardAccess(request, url, settings, now);
        if (!access.ok) return access.response;
        const memberId = safeDecodeURIComponent(boardMemberMatch[1]);
        const from = (url.searchParams.get('from') || '').trim();
        const to = (url.searchParams.get('to') || '').trim();
        const rawPeriod = url.searchParams.get('period');
        const period = ['today', 'yesterday', '7d', 'cycle', '30d', 'custom'].includes(rawPeriod)
          ? rawPeriod
          : from
            ? 'custom'
            : 'today';
        const detail = await buildMemberDetailPayload(db, memberId, { period, from, to, envDefaults, now });
        if (!detail) return jsonRes({ error: 'Member not found.' }, 404, {}, { allowCors: settings.boardAccessMode !== 'cli-only' });
        return jsonRes({ ...detail, serverVersion: SERVER_VERSION }, 200, {}, { allowCors: settings.boardAccessMode !== 'cli-only' });
      }

      // Member Usage Sync (Bearer member token)
      if (request.method === 'POST' && path === '/api/sync') {
        const syncClientIp = extractClientIp(request);
        const syncBlocked = await checkRateLimit('sync-auth', syncClientIp, now);
        if (syncBlocked) {
          return jsonRes(
            { error: `Too many failed sync auth attempts. Retry in ${syncBlocked.retrySec}s.` },
            429,
            { 'Retry-After': String(syncBlocked.retrySec) },
          );
        }
        const token = extractBearer(request);
        if (!token) {
          await recordAuthFailure('sync-auth', syncClientIp, now);
          return jsonRes({ error: 'Missing member Bearer token.' }, 401);
        }
        const tokenHash = await sha256Hex(token);
        const member = await db.get('SELECT * FROM members WHERE token_hash = ? AND active = 1', [tokenHash]);
        if (!member) {
          await recordAuthFailure('sync-auth', syncClientIp, now);
          return jsonRes({ error: 'Invalid or revoked member token.' }, 401);
        }
        await clearAuthFailure('sync-auth', syncClientIp);

        const body = await readJsonBody(request);
        const deviceId = String(body.deviceId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
        if (!deviceId) return jsonRes({ error: 'Missing valid deviceId.' }, 400);

        const buckets = Array.isArray(body.buckets) ? body.buckets : [];
        if (buckets.length > MAX_BUCKETS_PER_SYNC) {
          return jsonRes({ error: `Too many buckets in one sync (max ${MAX_BUCKETS_PER_SYNC}).` }, 400);
        }

        const rawReportedHash = String(body.account?.emailHash || '').trim().toLowerCase();
        const reportedEmailHash = /^[a-f0-9]{64}$/.test(rawReportedHash) ? rawReportedHash : null;
        const reportedAccountStatus = String(body.account?.status || '').trim().toLowerCase();
        const expectedEmailHash = member.expected_email_hash
          ? String(member.expected_email_hash).trim().toLowerCase()
          : null;
        const accountStatus = !expectedEmailHash
          ? 'unbound'
          : reportedEmailHash
            ? reportedEmailHash === expectedEmailHash
              ? 'verified'
              : 'mismatch'
            : reportedAccountStatus === 'mismatch'
              ? 'mismatch'
              : 'unknown';
        const effectiveRawBuckets = accountStatus === 'mismatch' ? [] : buckets;

        const settings = await loadSettings(db, envDefaults);

        // Enforce optional admin-configured minimum client version gate (prevents staying on / downgrading to legacy clients)
        const minClientVer = String(settings.minClientVersion || '').trim().replace(/^v/i, '');
        const incomingClientVer = String(body.client?.version || '').trim().slice(0, 24);
        if (
          minClientVer &&
          (!incomingClientVer ||
            !/^v?\d+\.\d+\.\d+/i.test(incomingClientVer) ||
            compareSemverStr(incomingClientVer, minClientVer) < 0)
        ) {
          const recentBlock = await db.get(
            `SELECT id FROM integrity_events WHERE member_id = ? AND device_id = ? AND kind = 'version.blocked' AND detected_at >= ? LIMIT 1`,
            [member.id, deviceId, now - 6 * 3_600_000],
          );
          if (!recentBlock) {
            const verLbl = incomingClientVer ? `v${incomingClientVer}` : '未知版本';
            await db.run(
              'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
              [
                randomId('int'),
                member.id,
                member.name,
                deviceId,
                'version.blocked',
                'warn',
                `${member.name} 的设备 #${deviceId.slice(-4)} 使用 ${verLbl} 客户端尝试同步，低于家庭组最低版本门禁 v${minClientVer}，已被拒绝。请提示该成员运行 agy-family update 升级。`,
                now,
              ],
            );
          }
          return jsonRes(
            {
              error: `Client version ${incomingClientVer || 'unknown'} is below the family minimum (v${minClientVer}). Run: agy-family update`,
              code: 'CLIENT_VERSION_TOO_OLD',
              minClientVersion: minClientVer,
              clientVersion: incomingClientVer || null,
            },
            426,
          );
        }

        // Enforce per-member active device ceiling to prevent random deviceId storage flooding
        const knownDevicesRows = await db.all(
          `SELECT DISTINCT device_id FROM (
             SELECT device_id FROM device_odometers WHERE member_id = ?
             UNION
             SELECT device_id FROM usage_buckets WHERE member_id = ?
             UNION
             SELECT device_id FROM member_devices WHERE member_id = ?
           )`,
          [member.id, member.id, member.id],
        );
        const knownDevices = new Set((knownDevicesRows || []).map((r) => r.device_id));
        if (!knownDevices.has(deviceId) && knownDevices.size >= MAX_DEVICES_PER_MEMBER) {
          const recentDevLimit = await db.get(
            `SELECT id FROM integrity_events WHERE member_id = ? AND device_id = ? AND kind = 'device.limit' AND detected_at >= ? LIMIT 1`,
            [member.id, deviceId, now - 30 * 60_000],
          );
          if (!recentDevLimit) {
            await db.run(
              'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
              [
                randomId('int'),
                member.id,
                member.name,
                deviceId,
                'device.limit',
                'high',
                `${member.name} 尝试从第 ${knownDevices.size + 1} 台新设备同步数据，已超出每人最多 ${MAX_DEVICES_PER_MEMBER} 台的限制并被拦截。可能原因：邀请码被分享给他人或多次重装换机；如属正常换机请在后台重置邀请码。`,
                now,
              ],
            );
          }
          const devDayKey = getPeriodWindow('today', { now, timezoneOffsetMin: settings.timezoneOffsetMin }).dateKey;
          await sendDedupedAlert({
            db,
            alertKey: `device:limit:${member.id}:${devDayKey}`,
            kind: 'integrity.device_limit',
            title: `[${settings.boardTitle}] 成员设备数超出上限（已拦截）`,
            message: `${member.name} 尝试从第 ${knownDevices.size + 1} 台新设备同步（每人上限 ${MAX_DEVICES_PER_MEMBER} 台），系统已拒绝同步。可能原因：邀请码外泄或频繁换机，如属正常换机可在后台重置邀请码。`,
            settings,
            payload: { memberName: member.name, deviceId, maxDevices: MAX_DEVICES_PER_MEMBER },
            now,
            fetchFn,
          });
          return jsonRes(
            { error: `Device limit reached for member (max ${MAX_DEVICES_PER_MEMBER}). Ask your manager to rotate your invite if you switched devices.` },
            429,
          );
        }

        const maxAllowedTs = now + 24 * 60 * 60 * 1000;
        const minAllowedTs = now - 400 * 24 * 60 * 60 * 1000;
        const normalizedBuckets = [];
        const unknownModelsSeen = new Set();
        const rateCheckOpts = {
          customPricing: settings.customPricing || null,
          pricingCache: settings.pricingCache || null,
          useLocalSources: false,
        };
        let minHour = Infinity;
        let maxHour = -Infinity;

        for (const [index, b] of effectiveRawBuckets.entries()) {
          if (!b || typeof b !== 'object') continue;
          const hourMs = Math.floor(Number(b.hourMs));
          if (!Number.isFinite(hourMs) || hourMs < minAllowedTs || hourMs > maxAllowedTs) continue;
          const normalizedHour = Math.floor(hourMs / 3_600_000) * 3_600_000;
          const source = b.source === 'cli' ? 'cli' : 'desktop';
          let model = normalizeModelName(b.model).replace(/[\x00-\x1f\x7f]/g, '').trim() || 'Unknown';
          if (!isKnownModelRate(model, rateCheckOpts)) {
            if (unknownModelsSeen.size >= MAX_UNKNOWN_MODELS_PER_SYNC && !unknownModelsSeen.has(model)) {
              model = 'Unknown';
            } else {
              unknownModelsSeen.add(model);
            }
          }
          const inputTokens = Math.min(MAX_TOKENS_PER_BUCKET, Math.max(0, Math.floor(Number(b.inputTokens) || 0)));
          const outputTokens = Math.min(MAX_TOKENS_PER_BUCKET, Math.max(0, Math.floor(Number(b.outputTokens) || 0)));
          const cacheReadTokens = Math.min(MAX_TOKENS_PER_BUCKET * 4, Math.max(0, Math.floor(Number(b.cacheReadTokens) || 0)));
          const thinkingTokens = Math.min(MAX_TOKENS_PER_BUCKET, Math.max(0, Math.floor(Number(b.thinkingTokens) || 0)));
          const steps = Math.min(MAX_STEPS_PER_BUCKET, Math.max(0, Math.floor(Number(b.steps) || 0)));
          if (inputTokens + outputTokens + cacheReadTokens + steps === 0) continue;

          // Server recomputes est_usd via 3-Tier Pricing Engine (custom -> models.dev/litellm cache -> builtin)
          // and NEVER trusts client-supplied estUsd when token counts are zero.
          const hasTokens = inputTokens + outputTokens + cacheReadTokens > 0;
          const serverEstUsd = hasTokens
            ? estimateUsageUsd({
                model,
                input: inputTokens,
                output: outputTokens,
                cacheRead: cacheReadTokens,
                customPricing: settings.customPricing || null,
                pricingCache: settings.pricingCache || null,
                useLocalSources: false,
                fallback: true,
              })
            : 0;
          const estUsd = hasTokens ? Math.max(0, serverEstUsd) : 0;

          if (normalizedHour < minHour) minHour = normalizedHour;
          if (normalizedHour > maxHour) maxHour = normalizedHour;
          normalizedBuckets.push({
            index,
            normalizedHour,
            source,
            model,
            inputTokens,
            outputTokens,
            cacheReadTokens,
            thinkingTokens,
            steps,
            estUsd,
          });
        }

        const writeStmts = [];
        const rollbackFindings = [];

        // Check existing buckets for monotonic rollback attempts (1 SELECT covering the sync range)
        if (normalizedBuckets.length > 0) {
          const existingRows = await db.all(
            'SELECT bucket_hour_ms, source, model, input_tokens, output_tokens, cache_read_tokens, thinking_tokens, steps, est_usd FROM usage_buckets WHERE member_id = ? AND device_id = ? AND bucket_hour_ms >= ? AND bucket_hour_ms <= ?',
            [member.id, deviceId, minHour, maxHour],
          );
          const existingMap = new Map();
          for (const r of existingRows || []) {
            existingMap.set(`${r.bucket_hour_ms}|${r.source}|${r.model}`, r);
          }

          for (const nb of normalizedBuckets) {
            const ex = existingMap.get(`${nb.normalizedHour}|${nb.source}|${nb.model}`);
            if (ex) {
              const stepDrop = nb.steps < Number(ex.steps || 0);
              const inDrop = nb.inputTokens < Number(ex.input_tokens || 0);
              const outDrop = nb.outputTokens < Number(ex.output_tokens || 0);
              const cacheDrop = nb.cacheReadTokens < Number(ex.cache_read_tokens || 0);
              const thinkingDrop = nb.thinkingTokens < Number(ex.thinking_tokens || 0);
              if (stepDrop || inDrop || outDrop || cacheDrop || thinkingDrop) {
                const prevUsd = estimateUsageUsd({
                  model: nb.model,
                  input: Number(ex.input_tokens || 0),
                  output: Number(ex.output_tokens || 0),
                  cacheRead: Number(ex.cache_read_tokens || 0),
                  customPricing: settings.customPricing || null,
                  pricingCache: settings.pricingCache || null,
                  useLocalSources: false,
                  fallback: true,
                });
                rollbackFindings.push({
                  index: nb.index,
                  hourMs: nb.normalizedHour,
                  model: nb.model,
                  prevSteps: Number(ex.steps || 0),
                  nextSteps: nb.steps,
                  prevUsd,
                  nextUsd: nb.estUsd,
                });
              }
            }

            writeStmts.push({
              sql: UPSERT_BUCKET_SQL,
              params: [
                member.id,
                deviceId,
                nb.normalizedHour,
                nb.source,
                nb.model,
                nb.inputTokens,
                nb.outputTokens,
                nb.cacheReadTokens,
                nb.thinkingTokens,
                nb.steps,
                nb.estUsd,
                now,
              ],
            });
          }
        }

        // Check zero-PII device odometer for local DB deletion / history wipe
        // (skipped while paused on a mismatched non-family Google account)
        let odometerShrinkSummary = null;
        let sessionWipeSummary = null;
        let sessionWipeSeverity = 'warn';
        let hasOdometerDbDrop = false;
        if (accountStatus !== 'mismatch' && body.odometer && typeof body.odometer === 'object') {
          const dbFiles = Math.max(0, Math.floor(Number(body.odometer.dbFiles) || 0));
          const allTimeSteps = Math.max(0, Math.floor(Number(body.odometer.allTimeSteps) || 0));
          const allTimeTokens = Math.max(0, Math.floor(Number(body.odometer.allTimeTokens) || 0));
          let prevOdo = null;
          try {
            prevOdo = await db.get(
              'SELECT max_db_files, max_all_time_steps, max_all_time_tokens, last_db_files, last_all_time_steps, last_all_time_tokens, session_watermarks_json FROM device_odometers WHERE member_id = ? AND device_id = ?',
              [member.id, deviceId],
            );
          } catch {
            prevOdo = await db.get(
              'SELECT max_db_files, max_all_time_steps, max_all_time_tokens, last_db_files, last_all_time_steps, last_all_time_tokens FROM device_odometers WHERE member_id = ? AND device_id = ?',
              [member.id, deviceId],
            );
          }

          if (prevOdo) {
            const maxDb = Number(prevOdo.max_db_files || 0);
            const maxSteps = Number(prevOdo.max_all_time_steps || 0);
            const prevLastDb = Number(prevOdo.last_db_files ?? maxDb);
            const prevLastSteps = Number(prevOdo.last_all_time_steps ?? maxSteps);
            const dbDrop = maxDb - dbFiles;
            const stepDrop = maxSteps - allTimeSteps;
            const freshDbDrop = prevLastDb - dbFiles;
            const freshStepDrop = prevLastSteps - allTimeSteps;

            // Require real conversation DB deletion (>=2 files w/ >=10 steps, or >=1 file w/ >=25 steps)
            // OR a large step disappearance (>=50 steps AND >=2% of all-time steps) when DB count is unchanged.
            // Avoid raw token-drop triggers because cacheRead makes a single normal turn 200k-400k+ tokens.
            const belowMaxDb = (dbDrop >= 2 && stepDrop >= 10) || (dbDrop >= 1 && stepDrop >= 25);
            const freshDbShrink = freshDbDrop >= 1 && freshStepDrop >= 5;
            hasOdometerDbDrop = belowMaxDb && freshDbShrink;

            const belowMaxStepsOnly = stepDrop >= 50 && (maxSteps > 0 ? stepDrop / maxSteps >= 0.02 : true);
            const freshStepsOnly = freshStepDrop >= 50;
            const hasOdometerStepWipe = !hasOdometerDbDrop && belowMaxStepsOnly && freshStepsOnly;

            if (hasOdometerDbDrop || hasOdometerStepWipe) {
              const recentOdoShrink = !hasOdometerDbDrop
                ? await db.get(
                    `SELECT id FROM integrity_events WHERE member_id = ? AND device_id = ? AND kind = 'odometer.shrink' AND detected_at >= ? LIMIT 1`,
                    [member.id, deviceId, now - 6 * 60 * 60_000],
                  )
                : null;
              if (!recentOdoShrink) {
                odometerShrinkSummary = hasOdometerDbDrop
                  ? `${member.name} 本机保存的历史对话文件变少了（对话文件 ${prevLastDb} -> ${dbFiles} 个，累计轮次 ${prevLastSteps} -> ${allTimeSteps}）。可能原因：手动删除了聊天会话、清理了本地缓存或重装客户端。已上报到服务端的历史统计不受影响。`
                  : `${member.name} 本机历史对话累计记录大幅减少（对话文件仍为 ${dbFiles} 个，累计轮次 ${prevLastSteps} -> ${allTimeSteps}）。可能原因：批量清理或删改了旧对话内容，或旧版客户端触发了长会话压缩。已上报到服务端的历史统计不受影响。`;
              }
            }
          }

          const sessEval = evaluateSessionWatermarks({
            prevJson: prevOdo?.session_watermarks_json || null,
            incomingSessions: body.sessionWatermarks,
            now,
          });
          if (!odometerShrinkSummary && (sessEval.vanishedCount > 0 || sessEval.shrunkenCount > 0)) {
            const recentSess = await db.get(
              `SELECT id FROM integrity_events WHERE member_id = ? AND device_id = ? AND kind = 'session.wipe' AND detected_at >= ? LIMIT 1`,
              [member.id, deviceId, now - 6 * 3_600_000],
            );
            if (!recentSess) {
              const parts = [];
              if (sessEval.vanishedCount > 0) parts.push(`${sessEval.vanishedCount} 个近期活跃会话消失（共 ${sessEval.vanishedSteps} 轮）`);
              if (sessEval.shrunkenCount > 0) parts.push(`${sessEval.shrunkenCount} 个会话步数异常减少（共减少 ${sessEval.shrunkenSteps} 轮）`);
              sessionWipeSeverity = sessEval.vanishedSteps + sessEval.shrunkenSteps >= 20 || sessEval.vanishedCount >= 2 ? 'high' : 'warn';
              sessionWipeSummary = `${member.name} 的设备 #${deviceId.slice(-4)} 检测到单会话记录异常：${parts.join('，')}。即使总步数看似不变或增加，单条历史对话删除也会被匿名会话里程表捕获；已上报到服务端的统计不受影响。`;
            }
          }

          writeStmts.push({
            sql: UPSERT_ODOMETER_SQL,
            params: [
              member.id,
              deviceId,
              dbFiles,
              allTimeSteps,
              allTimeTokens,
              dbFiles,
              allTimeSteps,
              allTimeTokens,
              normalizedBuckets.length > 0 ? now : null,
              sessEval.nextJson,
              now,
            ],
          });
        }

        // Log integrity events (stored server-side, never overwritable by client).
        // UPSERT_BUCKET_SQL always preserves high-water MAX() values silently; only escalate to a
        // visible risk event / webhook when the rollback is corroborated by DB deletion or represents
        // a material loss (so normal IDE compaction/retry drift never spams false-positive alerts).
        const integrityBlockedCount = rollbackFindings.length;
        let rollbackAlertSummary = '';
        if (rollbackFindings.length > 0) {
          const scored = rollbackFindings.map((f) => {
            const usdDrop = Math.max(0, (Number(f.prevUsd) || 0) - (Number(f.nextUsd) || 0));
            const dropRatio = f.prevUsd > 0 ? usdDrop / f.prevUsd : 0;
            const stepDrop = Math.max(0, (Number(f.prevSteps) || 0) - (Number(f.nextSteps) || 0));
            return { ...f, usdDrop, dropRatio, stepDrop };
          });
          scored.sort((a, b) => b.usdDrop - a.usdDrop || b.stepDrop - a.stepDrop);
          const sample = scored[0];
          const totalUsdDrop = scored.reduce((acc, f) => acc + f.usdDrop, 0);
          const isMaterialRollback =
            hasOdometerDbDrop ||
            (sample.usdDrop >= 3.0 && sample.dropRatio >= 0.5) ||
            (scored.length >= 2 && totalUsdDrop >= 5.0);

          if (isMaterialRollback) {
            const hourLabel = fmtBoardHourZh(sample.hourMs, settings.timezoneOffsetMin);
            const moreNote = scored.length > 1 ? `，共涉及 ${scored.length} 个时段` : '';
            const causeNote = hasOdometerDbDrop
              ? '可能原因：删除了本地聊天记录或清理了对话数据库。'
              : '可能原因：删除了本地聊天记录、清理了对话数据库，或旧版客户端触发了长会话压缩。';
            const candidateSummary = `${member.name} 在 ${hourLabel} 时段的 ${sample.model} 用量记录变小了（从 $${sample.prevUsd.toFixed(2)} / ${sample.prevSteps} 轮 变为 $${sample.nextUsd.toFixed(2)} / ${sample.nextSteps} 轮${moreNote}）。${causeNote}系统已自动保留原数值，不会少算已用额度。`;
            const recentRollbacks =
              (await db.all(
                `SELECT id, summary, detected_at FROM integrity_events WHERE member_id = ? AND device_id = ? AND kind = 'bucket.rollback' AND detected_at >= ? ORDER BY detected_at DESC LIMIT 20`,
                [member.id, deviceId, now - 24 * 60 * 60_000],
              )) || [];
            const sameHourLogged = recentRollbacks.some((r) => String(r.summary || '').includes(hourLabel));
            const dailyCapReached = recentRollbacks.length >= 3;
            if (!sameHourLogged && !dailyCapReached) {
              rollbackAlertSummary = candidateSummary;
              writeStmts.push({
                sql: 'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                params: [
                  randomId('int'),
                  member.id,
                  member.name,
                  deviceId,
                  'bucket.rollback',
                  'high',
                  rollbackAlertSummary.slice(0, 400),
                  now,
                ],
              });
            }
          }
        }
        if (odometerShrinkSummary) {
          writeStmts.push({
            sql: 'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            params: [
              randomId('int'),
              member.id,
              member.name,
              deviceId,
              'odometer.shrink',
              hasOdometerDbDrop || rollbackAlertSummary ? 'high' : 'warn',
              odometerShrinkSummary.slice(0, 400),
              now,
            ],
          });
        }
        if (sessionWipeSummary) {
          writeStmts.push({
            sql: 'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            params: [
              randomId('int'),
              member.id,
              member.name,
              deviceId,
              'session.wipe',
              sessionWipeSeverity,
              sessionWipeSummary.slice(0, 400),
              now,
            ],
          });
        }

        const clientKind = body.client?.kind === 'extension' ? 'extension' : 'cli';
        const clientVersion = String(body.client?.version || '').slice(0, 24);
        const clientPlatform = normalizeClientPlatform(body.client?.platform);
        const syncIp = extractClientIp(request);
        const syncGeo = extractClientGeo(request);

        // Detect client payload tamper signatures (zero-token billed steps / implausibly shrunken tokens-per-step)
        let payloadAnomalySummary = '';
        if (accountStatus !== 'mismatch' && normalizedBuckets.length > 0) {
          let batchSteps = 0;
          let batchTokens = 0;
          let zeroTokenHighStepBucket = null;
          for (const nb of normalizedBuckets) {
            const bTok = nb.inputTokens + nb.outputTokens + nb.cacheReadTokens;
            batchSteps += nb.steps;
            batchTokens += bTok;
            if (nb.steps >= 5 && bTok === 0 && !zeroTokenHighStepBucket) {
              zeroTokenHighStepBucket = nb;
            }
          }
          const avgTokPerStep = batchSteps > 0 ? Math.round(batchTokens / batchSteps) : 0;
          if (zeroTokenHighStepBucket || (batchSteps >= 10 && avgTokPerStep < 150)) {
            const recentAnom = await db.get(
              `SELECT id FROM integrity_events WHERE member_id = ? AND device_id = ? AND kind = 'payload.anomaly' AND detected_at >= ? LIMIT 1`,
              [member.id, deviceId, now - 6 * 3_600_000],
            );
            if (!recentAnom) {
              payloadAnomalySummary = zeroTokenHighStepBucket
                ? `${member.name} 的设备 #${deviceId.slice(-4)} 上报了 ${zeroTokenHighStepBucket.steps} 轮 ${zeroTokenHighStepBucket.model} 对话但 Token 数为 0，疑似本地篡改或清空了 Token 统计。`
                : `${member.name} 的设备 #${deviceId.slice(-4)} 上报了 ${batchSteps} 轮对话但总 Token 仅 ${batchTokens}（平均 ${avgTokPerStep} Tokens/轮，远低于正常水平），疑似本地按比例缩水上报数据。`;
              writeStmts.push({
                sql: 'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                params: [
                  randomId('int'),
                  member.id,
                  member.name,
                  deviceId,
                  'payload.anomaly',
                  'high',
                  payloadAnomalySummary.slice(0, 400),
                  now,
                ],
              });
            }
          }
        }

        // Detect client version downgrade on the same device & client kind (e.g. rolling back to bypass checks)
        let versionDowngradeSummary = '';
        if (clientVersion) {
          try {
            const prevDev = await db.get(
              'SELECT client_kind, client_version FROM member_devices WHERE member_id = ? AND device_id = ?',
              [member.id, deviceId],
            );
            if (
              prevDev &&
              prevDev.client_kind === clientKind &&
              prevDev.client_version &&
              compareSemverStr(clientVersion, prevDev.client_version) < 0
            ) {
              const recentDown = await db.get(
                `SELECT id FROM integrity_events WHERE member_id = ? AND device_id = ? AND kind = 'version.downgrade' AND detected_at >= ? LIMIT 1`,
                [member.id, deviceId, now - 24 * 3_600_000],
              );
              if (!recentDown) {
                versionDowngradeSummary = `${member.name} 的设备 #${deviceId.slice(-4)}（${clientKind === 'extension' ? '插件' : 'CLI'}）版本从 v${prevDev.client_version} 回退至 v${clientVersion}，可能是手动降级或使用了修改版客户端。`;
                writeStmts.push({
                  sql: 'INSERT INTO integrity_events (id, member_id, member_name, device_id, kind, severity, summary, detected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                  params: [
                    randomId('int'),
                    member.id,
                    member.name,
                    deviceId,
                    'version.downgrade',
                    'warn',
                    versionDowngradeSummary.slice(0, 400),
                    now,
                  ],
                });
              }
            }
          } catch {
            // Ignore when member_devices table is unavailable during partial migration.
          }
        }

        writeStmts.push({
          sql: 'UPDATE members SET last_seen_at = ?, last_client_kind = ?, last_client_version = ?, last_email_hash = COALESCE(?, last_email_hash), last_account_status = ? WHERE id = ?',
          params: [now, clientKind, clientVersion, reportedEmailHash, accountStatus, member.id],
        });
        writeStmts.push({
          sql: UPSERT_MEMBER_DEVICE_SQL,
          params: [
            member.id,
            deviceId,
            clientPlatform,
            clientKind,
            clientVersion,
            syncIp,
            syncGeo.country,
            syncGeo.city,
            now,
            now,
          ],
        });

        const usageThroughAt = acceptedCoverage(body, { accountStatus, count: normalizedBuckets.length, blocked: integrityBlockedCount, now });
        if (usageThroughAt !== null) {
          writeStmts.push({
            sql: `INSERT INTO device_sync_coverage (member_id, device_id, through_at) VALUES (?, ?, ?)
                  ON CONFLICT(member_id, device_id) DO UPDATE SET through_at=MAX(through_at, excluded.through_at)`,
            params: [member.id, deviceId, usageThroughAt],
          });
        }
        let masterQuotaUpdated = false;
        const normSubQuota = normalizeSubscriptionQuotaPayload(body.subscriptionQuota, now);
        if (normSubQuota) {
          // Never allow member sync payloads to spoof `source: "manual"` and bypass observedAt monotonic guards.
          normSubQuota.source = 'sync';
          const isMismatch = accountStatus === 'mismatch';
          const isExplicitMaster = Boolean(body.subscriptionQuota?.isMasterExplicit);
          const incomingQuotaHash = String(body.subscriptionQuota?.emailHash || '').trim().toLowerCase();
          const validIncomingHash = /^[a-f0-9]{64}$/.test(incomingQuotaHash) ? incomingQuotaHash : '';
          const boundHash = String(member.expected_email_hash || '').trim().toLowerCase();
          const quotaHashMatchesMember = boundHash
            ? (validIncomingHash ? validIncomingHash === boundHash : !isMismatch)
            : (!isMismatch || isExplicitMaster);
          const safeLabel = normSubQuota.accountLabel || member.email_hint || member.name || '';
          const normWithLabel = { ...normSubQuota, accountLabel: safeLabel, source: 'sync' };
          if (!isMismatch && quotaHashMatchesMember) {
            writeStmts.push({
              sql: UPSERT_SUBSCRIPTION_QUOTA_SQL,
              params: buildSubscriptionQuotaParams(`member:${member.id}`, member.id, normWithLabel, now),
            });
            if (member.role === 'member' && boundHash && accountStatus === 'verified') {
              masterQuotaUpdated = true;
            }
          }
          if (member.role === 'manager' && quotaHashMatchesMember) {
            writeStmts.push({
              sql: UPSERT_SUBSCRIPTION_QUOTA_SQL,
              params: buildSubscriptionQuotaParams('master', member.id, normWithLabel, now),
            });
            masterQuotaUpdated = true;
          }
        }

        const prevMasterQuota = masterQuotaUpdated ? await loadMasterSubscriptionQuota(db, now) : null;
        await runBatchedWrites(db, writeStmts);
        const accepted = normalizedBuckets.length;

        if (masterQuotaUpdated) {
          const { masterSubscriptionQuota, outliers } = await loadAllSubscriptionQuotas(db, now);
          await maybeAlertQuotaOutliers({
            db,
            outliers,
            triggeringMember: member,
            settings,
            now,
            fetchFn,
          });
          await recordPoolChanges(db, prevMasterQuota, masterSubscriptionQuota);
          await maybeAlertLowMasterQuota({ db, masterQuota: masterSubscriptionQuota, settings, now, fetchFn });
        }

        const capSnap = await computeMemberCapsSnapshot(db, member, settings, now);

        // Fire deduped integrity webhook alerts
        if (payloadAnomalySummary) {
          await sendDedupedAlert({
            db,
            alertKey: `integrity:payload:${member.id}:${deviceId}:${capSnap.dateKey}`,
            kind: 'integrity.payload_anomaly',
            title: `[${settings.boardTitle}] 检测到异常用量数据上报`,
            message: payloadAnomalySummary,
            settings,
            payload: { memberId: member.id, memberName: member.name, deviceId },
            now,
            fetchFn,
          });
        }
        if (versionDowngradeSummary) {
          await sendDedupedAlert({
            db,
            alertKey: `integrity:downgrade:${member.id}:${deviceId}:${capSnap.dateKey}`,
            kind: 'integrity.version_downgrade',
            title: `[${settings.boardTitle}] 检测到成员客户端版本回退`,
            message: versionDowngradeSummary,
            settings,
            payload: { memberId: member.id, memberName: member.name, deviceId, clientVersion },
            now,
            fetchFn,
          });
        }
        if (rollbackAlertSummary) {
          await sendDedupedAlert({
            db,
            alertKey: `integrity:rollback:${member.id}:${capSnap.dateKey}`,
            kind: 'integrity.rollback',
            title: `[${settings.boardTitle}] 检测到历史用量记录异常减少（已自动保留原值）`,
            message: rollbackAlertSummary,
            settings,
            payload: { memberName: member.name, rollbackCount: rollbackFindings.length },
            now,
            fetchFn,
          });
        }
        if (odometerShrinkSummary) {
          await sendDedupedAlert({
            db,
            alertKey: `integrity:odometer:${member.id}:${capSnap.dateKey}`,
            kind: 'integrity.odometer',
            title: `[${settings.boardTitle}] 检测到成员本地对话记录减少`,
            message: odometerShrinkSummary,
            settings,
            payload: { memberName: member.name },
            now,
            fetchFn,
          });
        }
        if (sessionWipeSummary) {
          await sendDedupedAlert({
            db,
            alertKey: `integrity:session-wipe:${member.id}:${deviceId}:${capSnap.dateKey}`,
            kind: 'integrity.session_wipe',
            title: `[${settings.boardTitle}] 检测到单个历史会话被删除或篡改`,
            message: sessionWipeSummary,
            settings,
            payload: { memberId: member.id, memberName: member.name, deviceId },
            now,
            fetchFn,
          });
        }

        // Fire deduped cap alerts across daily, weekly, and cycle scopes
        const capAlerts = [
          {
            status: capSnap.dailyStatus,
            scope: 'daily',
            keySuffix: capSnap.dateKey,
            labelZh: '日约定上限',
            used: capSnap.dailyUsedUsd,
            cap: capSnap.dailyCapUsd,
            pct: capSnap.dailyPct,
          },
          {
            status: capSnap.weeklyStatus,
            scope: 'weekly',
            keySuffix: capSnap.weekKey,
            labelZh: '近 7 天约定上限',
            used: capSnap.weeklyUsedUsd,
            cap: capSnap.weeklyCapUsd,
            pct: capSnap.weeklyPct,
          },
          {
            status: capSnap.cycleStatus,
            scope: 'cycle',
            keySuffix: capSnap.cycleKey,
            labelZh: '本周期约定上限',
            used: capSnap.cycleUsedUsd,
            cap: capSnap.cycleCapUsd,
            pct: capSnap.cyclePct,
          },
        ];

        for (const ca of capAlerts) {
          if (ca.status !== 'over' && ca.status !== 'warn') continue;
          const isOver = ca.status === 'over';
          await sendDedupedAlert({
            db,
            alertKey: `cap:${ca.scope}:${member.id}:${ca.keySuffix}:${ca.status}`,
            kind: `cap.${ca.scope}.${ca.status}`,
            title: `[${settings.boardTitle}] ${ca.labelZh}${isOver ? '已超' : '预警'}`,
            message: `${member.name} ${ca.labelZh}已消耗 $${ca.used.toFixed(2)} / $${ca.cap.toFixed(2)} (${ca.pct}%)`,
            settings,
            payload: { memberName: member.name, scope: ca.scope, ...capSnap },
            now,
            fetchFn,
          });
        }

        const todayBoard = await buildBoardPayload(db, { period: 'today', envDefaults, now });
        const todayMember = (todayBoard.members || []).find((m) => m.id === member.id) || null;

        // Fire deduped percentage-quota alert when subscription / pool / custom quota triggers warn or over
        // In subscription mode, when a fresh quota snapshot arrives, evaluate all active members so idle
        // members pushed over their weekly share are alerted immediately without waiting for their own sync.
        const isSubQuotaMode = todayBoard.summary.quotaMode === 'subscription';
        if (masterQuotaUpdated) {
          await reportQuotaChange({ db, board: todayBoard, prevMasterQuota, settings, now, fetchFn });
        }
        const quotaAlertTargets = isSubQuotaMode && (masterQuotaUpdated || usageThroughAt !== null)
          ? (todayBoard.members || [])
          : todayMember
            ? [todayMember]
            : [];
        await maybeAlertMemberQuotaThresholds({
          db,
          todayBoard,
          targetMembers: quotaAlertTargets,
          settings,
          dateKey: capSnap.dateKey,
          weekKey: capSnap.weekKey,
          now,
          fetchFn,
        });

        return jsonRes({
          ok: true,
          acceptedBuckets: accepted,
          ...(accepted > 0 && accepted < buckets.length ? { acceptedBucketIndexes: normalizedBuckets.map((b) => b.index) } : {}),
          pausedByAccountMismatch: accountStatus === 'mismatch',
          masterQuotaUpdated,
          masterSubscriptionQuota: todayBoard.masterSubscriptionQuota,
          integrityBlocked: integrityBlockedCount,
          ...(integrityBlockedCount ? { integrityBlockedBucketIndexes: rollbackFindings.map((r) => r.index) } : {}),
          usageThroughAt,
          syncMode: body.syncMode === 'delta' ? 'delta' : 'full',
          syncedAt: now,
          boardUrl: inferPublicOrigin(request, publicBaseUrl),
          member: {
            id: member.id,
            name: member.name,
            expectedEmailHash,
            accountBound: Boolean(expectedEmailHash),
            accountStatus,
            quotaMode: todayBoard.summary.quotaMode,
            quotaPct: todayMember ? todayMember.quotaPct : null,
            isAutoQuota: todayMember ? todayMember.isAutoQuota : true,
            sharePct: todayMember ? todayMember.sharePct : 0,
            poolUsedPct: todayMember ? todayMember.poolUsedPct : 0,
            quotaUsedPct: todayMember ? todayMember.quotaUsedPct : 0,
            quotaStatus: todayMember ? todayMember.quotaStatus : 'ok',
            quotaProvisional: Boolean(todayMember?.quotaProvisional),
            limitingQuotaPool: todayMember ? todayMember.limitingQuotaPool : null,
            ...capSnap,
          },
          syncIntervalSeconds: clampSyncIntervalSeconds(settings.syncIntervalSeconds),
          pool: {
            quotaMode: todayBoard.summary.quotaMode,
            poolTotalCredits: todayBoard.summary.poolTotalCredits,
            poolUsedPct: todayBoard.summary.poolUsedPct,
            todayUsd: todayBoard.summary.totalUsd,
            todayCapUsd: todayBoard.summary.totalCapUsd,
            onlineCount: todayBoard.summary.onlineCount,
            memberCount: todayBoard.summary.memberCount,
          },
        });
      }

      // --- Admin Routes (strict same-origin, zero wildcard CORS) ---
      if (path.startsWith('/api/admin/')) {
        const authErr = await requireAdmin(request, now, url);
        if (authErr) return authErr;

        if (request.method === 'GET' && path === '/api/admin/overview') {
          const settings = await loadSettings(db, envDefaults);
          const membersRows = await db.all(
            "SELECT id, name, role, color, quota_pct, expected_email_hash, email_hint, email_address, last_account_status, daily_cap_usd, weekly_cap_usd, cycle_cap_usd, active, created_at, last_seen_at, last_client_kind, last_client_version FROM members ORDER BY CASE WHEN role = 'manager' THEN 0 ELSE 1 END, created_at ASC",
          );
          const resolvedQuotas = resolveFamilyQuotas((membersRows || []).filter((m) => m.active));
          let deviceRows = [];
          try {
            deviceRows = await db.all(
              deviceCoverageSql,
            );
          } catch {
            deviceRows = [];
          }
          const devicesByMember = new Map();
          for (const d of deviceRows || []) {
            const list = devicesByMember.get(d.member_id) || [];
            list.push({
              deviceId: d.device_id,
              platform: d.platform || '',
              clientKind: d.client_kind || '',
              clientVersion: d.client_version || '',
              lastIp: d.last_ip || '',
              lastCountry: d.last_country || '',
              lastCity: d.last_city || '',
              lastSeenAt: d.last_seen_at || null,
              firstSeenAt: d.first_seen_at || null,
              usageThroughAt: d.through_at || null,
            });
            devicesByMember.set(d.member_id, list);
          }

          const members = (membersRows || []).map((m) => {
            const q = resolvedQuotas.get(m.id);
            return {
              ...m,
              expected_email_hash: m.expected_email_hash || null,
              account_bound: Boolean(m.expected_email_hash),
              account_status: m.expected_email_hash ? m.last_account_status || 'unknown' : 'unbound',
              effective_quota_pct: q ? q.quotaPct : 0,
              is_auto_quota: q ? q.isAutoQuota : m.quota_pct === null || m.quota_pct === undefined,
              devices: devicesByMember.get(m.id) || [],
            };
          });
          const snapshots = await db.all(
            'SELECT id, balance, note, recorded_at FROM credit_snapshots ORDER BY recorded_at DESC LIMIT 20',
          );
          const alerts = await db.all(
            'SELECT alert_key, kind, summary, sent_at FROM alert_log ORDER BY sent_at DESC LIMIT 20',
          );
          let integrityEvents = [];
          try {
            integrityEvents = await db.all(
              'SELECT id, member_id, member_name, kind, severity, summary, detected_at FROM integrity_events ORDER BY detected_at DESC LIMIT 30',
            );
          } catch {
            integrityEvents = [];
          }
          const masterSubscriptionQuota = await loadMasterSubscriptionQuota(db, now);
          const auditDiagnostics = await buildAdminAuditDiagnostics(db, {
            members,
            settings,
            masterSubscriptionQuota,
            integrityEvents,
            now,
          });
          return adminJsonRes({
            settings,
            serverVersion: SERVER_VERSION,
            pricingTable: buildEffectivePricingTable(settings),
            masterSubscriptionQuota,
            members,
            maxMembers: MAX_FAMILY_MEMBERS,
            snapshots,
            alerts,
            integrityEvents,
            auditDiagnostics,
          });
        }

        if (request.method === 'POST' && path === '/api/admin/members') {
          const existingRows = await db.all('SELECT color FROM members');
          if ((existingRows || []).length >= MAX_FAMILY_MEMBERS) {
            return adminJsonRes(
              {
                error: `Google 家庭组最多支持 ${MAX_FAMILY_MEMBERS} 位成员（1 位家庭组管理员 + 5 位家庭成员）。`,
                maxMembers: MAX_FAMILY_MEMBERS,
              },
              400,
            );
          }

          const body = await readJsonBody(request);
          const name = String(body.name || '').trim().slice(0, 40);
          if (!name) return adminJsonRes({ error: 'Member name is required.' }, 400);
          const role = body.role === 'manager' ? 'manager' : 'member';
          const defaultPalette = ['#f54e00', '#1f8a65', '#3b7dd8', '#8b5cf6', '#c08532', '#cf2d56'];
          const usedColors = new Set((existingRows || []).map((r) => String(r.color || '').toLowerCase()));
          const nextAutoColor = defaultPalette.find((c) => !usedColors.has(c)) || defaultPalette[(existingRows || []).length % defaultPalette.length];
          const color = /^#[0-9a-fA-F]{6}$/.test(String(body.color || '')) ? body.color : nextAutoColor;
          const quotaPct = parseQuotaPctInput(body.quotaPct);
          const emailParsed = await parseMemberEmailInput(body.email);
          const expectedEmailHash = emailParsed.action === 'set' ? emailParsed.hash : null;
          const emailHint = emailParsed.action === 'set' ? emailParsed.hint : null;
          const emailAddress = emailParsed.action === 'set' ? emailParsed.email : null;
          const initAccountStatus = expectedEmailHash ? 'unknown' : 'unbound';
          const dailyCap = body.dailyCapUsd === null || body.dailyCapUsd === undefined ? null : Math.max(0, Number(body.dailyCapUsd));
          const weeklyCap = body.weeklyCapUsd === null || body.weeklyCapUsd === undefined ? null : Math.max(0, Number(body.weeklyCapUsd));
          const cycleCap = body.cycleCapUsd === null || body.cycleCapUsd === undefined ? null : Math.max(0, Number(body.cycleCapUsd));

          const id = randomId('mem');
          const token = randomToken('agf');
          const tokenHash = await sha256Hex(token);

          const stmts = [];
          // Google Family Group rule: only one family manager per group.
          if (role === 'manager') {
            stmts.push({
              sql: "UPDATE members SET role = 'member' WHERE role = 'manager'",
              params: [],
            });
          }
          stmts.push({
            sql: `INSERT INTO members (id, name, role, color, token_hash, expected_email_hash, email_hint, email_address, last_account_status, quota_pct, daily_cap_usd, weekly_cap_usd, cycle_cap_usd, active, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
            params: [
              id,
              name,
              role,
              color,
              tokenHash,
              expectedEmailHash,
              emailHint,
              emailAddress,
              initAccountStatus,
              quotaPct,
              dailyCap,
              weeklyCap,
              cycleCap,
              now,
            ],
          });
          await runBatchedWrites(db, stmts);

          const settings = await loadSettings(db, envDefaults);
          const origin = inferPublicOrigin(request, publicBaseUrl);
          const inviteUri = encodeInviteUri({
            url: origin,
            token,
            memberName: name,
            boardTitle: settings.boardTitle,
            viewKey: settings.boardViewKey || '',
            expectedEmailHash: expectedEmailHash || '',
          });

          return adminJsonRes(
            {
              ok: true,
              member: {
                id,
                name,
                role,
                color,
                quotaPct,
                accountBound: Boolean(expectedEmailHash),
                emailHint,
                emailAddress,
                dailyCapUsd: dailyCap,
                weeklyCapUsd: weeklyCap,
                cycleCapUsd: cycleCap,
              },
              token,
              inviteUri,
            },
            201,
          );
        }

        const rotateMatch = path.match(/^\/api\/admin\/members\/([^/]+)\/rotate$/);
        if (request.method === 'POST' && rotateMatch) {
          const id = safeDecodeURIComponent(rotateMatch[1]);
          const member = await db.get(
            'SELECT id, name, color, expected_email_hash, email_hint FROM members WHERE id = ?',
            [id],
          );
          if (!member) return adminJsonRes({ error: 'Member not found.' }, 404);

          const token = randomToken('agf');
          const tokenHash = await sha256Hex(token);
          await runBatchedWrites(db, [
            { sql: 'UPDATE members SET token_hash = ? WHERE id = ?', params: [tokenHash, id] },
            { sql: 'DELETE FROM web_sessions WHERE member_id = ?', params: [id] },
            { sql: 'DELETE FROM web_tickets WHERE member_id = ?', params: [id] },
          ]);

          const settings = await loadSettings(db, envDefaults);
          const origin = inferPublicOrigin(request, publicBaseUrl);
          const inviteUri = encodeInviteUri({
            url: origin,
            token,
            memberName: member.name,
            boardTitle: settings.boardTitle,
            viewKey: settings.boardViewKey || '',
            expectedEmailHash: member.expected_email_hash || '',
          });
          return adminJsonRes({
            ok: true,
            member: { id: member.id, name: member.name, color: member.color, emailHint: member.email_hint || null },
            token,
            inviteUri,
          });
        }

        const memberMatch = path.match(/^\/api\/admin\/members\/([^/]+)$/);
        if (memberMatch) {
          const id = safeDecodeURIComponent(memberMatch[1]);
          if (request.method === 'PATCH') {
            const existing = await db.get('SELECT * FROM members WHERE id = ?', [id]);
            if (!existing) return adminJsonRes({ error: 'Member not found.' }, 404);
            const body = await readJsonBody(request);
            const nextName = body.name !== undefined ? String(body.name).trim().slice(0, 40) || existing.name : existing.name;
            const nextRole =
              body.role !== undefined
                ? body.role === 'manager'
                  ? 'manager'
                  : 'member'
                : existing.role === 'manager'
                  ? 'manager'
                  : 'member';
            const nextColor =
              body.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(body.color)) ? body.color : existing.color;
            const nextQuotaPct = body.quotaPct === undefined ? existing.quota_pct : parseQuotaPctInput(body.quotaPct);
            const nextDaily = body.dailyCapUsd === undefined ? existing.daily_cap_usd : body.dailyCapUsd === null ? null : Math.max(0, Number(body.dailyCapUsd));
            const nextWeekly = body.weeklyCapUsd === undefined ? existing.weekly_cap_usd : body.weeklyCapUsd === null ? null : Math.max(0, Number(body.weeklyCapUsd));
            const nextCycle = body.cycleCapUsd === undefined ? existing.cycle_cap_usd : body.cycleCapUsd === null ? null : Math.max(0, Number(body.cycleCapUsd));
            const nextActive = body.active === undefined ? existing.active : body.active ? 1 : 0;

            const emailParsed = await parseMemberEmailInput(body.email);
            let nextExpectedHash = existing.expected_email_hash || null;
            let nextEmailHint = existing.email_hint || null;
            let nextEmailAddress = existing.email_address || null;
            let nextAccountStatus = existing.last_account_status || (nextExpectedHash ? 'unknown' : 'unbound');
            if (emailParsed.action === 'clear') {
              nextExpectedHash = null;
              nextEmailHint = null;
              nextEmailAddress = null;
              nextAccountStatus = 'unbound';
            } else if (emailParsed.action === 'set') {
              nextExpectedHash = emailParsed.hash;
              nextEmailHint = emailParsed.hint;
              nextEmailAddress = emailParsed.email;
              const lastHash = existing.last_email_hash ? String(existing.last_email_hash).trim().toLowerCase() : '';
              nextAccountStatus = lastHash ? (lastHash === nextExpectedHash ? 'verified' : 'mismatch') : 'unknown';
            }

            const stmts = [];
            if (nextRole === 'manager') {
              stmts.push({
                sql: "UPDATE members SET role = 'member' WHERE role = 'manager' AND id != ?",
                params: [id],
              });
            }
            stmts.push({
              sql: 'UPDATE members SET name = ?, role = ?, color = ?, expected_email_hash = ?, email_hint = ?, email_address = ?, last_account_status = ?, quota_pct = ?, daily_cap_usd = ?, weekly_cap_usd = ?, cycle_cap_usd = ?, active = ? WHERE id = ?',
              params: [
                nextName,
                nextRole,
                nextColor,
                nextExpectedHash,
                nextEmailHint,
                nextEmailAddress,
                nextAccountStatus,
                nextQuotaPct,
                nextDaily,
                nextWeekly,
                nextCycle,
                nextActive,
                id,
              ],
            });
            if (nextExpectedHash !== (existing.expected_email_hash || null)) {
              stmts.push({ sql: 'DELETE FROM device_sync_coverage WHERE member_id = ?', params: [id] });
            }
            if (!nextActive) {
              stmts.push({ sql: 'DELETE FROM web_sessions WHERE member_id = ?', params: [id] });
              stmts.push({ sql: 'DELETE FROM web_tickets WHERE member_id = ?', params: [id] });
            }
            await runBatchedWrites(db, stmts);
            return adminJsonRes({
              ok: true,
              id,
              name: nextName,
              role: nextRole,
              quotaPct: nextQuotaPct,
              accountBound: Boolean(nextExpectedHash),
              emailHint: nextEmailHint,
              emailAddress: nextEmailAddress,
              accountStatus: nextAccountStatus,
              active: Boolean(nextActive),
            });
          }

          if (request.method === 'DELETE') {
            await runBatchedWrites(db, [
              { sql: 'DELETE FROM usage_buckets WHERE member_id = ?', params: [id] },
              { sql: 'DELETE FROM device_odometers WHERE member_id = ?', params: [id] },
              { sql: 'DELETE FROM device_sync_coverage WHERE member_id = ?', params: [id] },
              { sql: 'DELETE FROM member_devices WHERE member_id = ?', params: [id] },
              { sql: 'DELETE FROM subscription_quotas WHERE scope = ?', params: [`member:${id}`] },
              { sql: 'DELETE FROM web_sessions WHERE member_id = ?', params: [id] },
              { sql: 'DELETE FROM web_tickets WHERE member_id = ?', params: [id] },
              { sql: 'DELETE FROM integrity_events WHERE member_id = ?', params: [id] },
              { sql: 'DELETE FROM members WHERE id = ?', params: [id] },
            ]);
            return adminJsonRes({ ok: true, deleted: id });
          }
        }

        if (request.method === 'PATCH' && path === '/api/admin/settings') {
          const body = await readJsonBody(request);
          if (body && body.webhookUrl !== undefined) {
            const check = validateWebhookUrl(body.webhookUrl);
            if (!check.ok) return adminJsonRes({ error: check.error }, 400);
            body.webhookUrl = check.url;
          }
          if (body && body.poolTotalCredits !== undefined) {
            const n = Number(body.poolTotalCredits);
            body.poolTotalCredits = Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
          }
          if (body && body.monthlyPlanCost !== undefined) {
            const n = Number(body.monthlyPlanCost);
            body.monthlyPlanCost = Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
          }
          if (body && body.boardAccessMode !== undefined) {
            body.boardAccessMode = body.boardAccessMode === 'cli-only' ? 'cli-only' : 'public';
          }
          if (body && body.maskPublicEmail !== undefined) {
            body.maskPublicEmail = Boolean(body.maskPublicEmail);
          }
          if (body && body.maskPublicIp !== undefined) {
            body.maskPublicIp = Boolean(body.maskPublicIp);
          }
          if (body && body.monthlyPlanCurrency !== undefined) {
            const cur = String(body.monthlyPlanCurrency || 'USD').toUpperCase();
            body.monthlyPlanCurrency = ['USD', 'CNY', 'EUR', 'JPY'].includes(cur) ? cur : 'USD';
          }
          if (body && body.syncIntervalSeconds !== undefined) {
            body.syncIntervalSeconds = clampSyncIntervalSeconds(body.syncIntervalSeconds);
          }
          if (body && body.minClientVersion !== undefined) {
            const rawMin = String(body.minClientVersion || '').trim().replace(/^v/i, '');
            if (!rawMin) {
              body.minClientVersion = '';
            } else if (/^\d+\.\d+\.\d+$/.test(rawMin)) {
              body.minClientVersion = rawMin;
            } else {
              return adminJsonRes({ error: 'Invalid minClientVersion format (expected e.g. 0.6.45 or empty).' }, 400);
            }
          }
          const stmts = [];
          for (const [k, v] of Object.entries(body || {})) {
            if (!ALLOWED_SETTINGS_KEYS.has(k)) continue;
            stmts.push({
              sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
                    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
              params: [k, JSON.stringify(v), now],
            });
          }
          await runBatchedWrites(db, stmts);
          const updated = await loadSettings(db, envDefaults);
          return adminJsonRes({ ok: true, settings: updated });
        }

        if (request.method === 'POST' && path === '/api/admin/master-quota') {
          const body = await readJsonBody(request);
          const norm = normalizeSubscriptionQuotaPayload(body, now);
          if (!norm) {
            return adminJsonRes(
              { error: 'At least one valid subscription quota pool (gemini-5h / gemini-weekly / 3p-5h / 3p-weekly) is required.' },
              400,
            );
          }
          const mgr = await db.get(
            "SELECT id, expected_email_hash, email_address, email_hint, name FROM members WHERE role = 'manager' AND active = 1 LIMIT 1",
          );
          const incomingHashRaw = String(body?.emailHash || '').trim().toLowerCase();
          const incomingHash = /^[a-f0-9]{64}$/.test(incomingHashRaw) ? incomingHashRaw : '';
          const mgrHash = String(mgr?.expected_email_hash || '').trim().toLowerCase();
          if (mgrHash && incomingHash && incomingHash !== mgrHash) {
            return adminJsonRes(
              {
                error:
                  'Master subscription quota rejected: active account emailHash does not match the board manager bound email.',
                code: 'MASTER_ACCOUNT_MISMATCH',
              },
              409,
            );
          }
          const normWithLabel = {
            ...norm,
            accountLabel: norm.accountLabel || mgr?.email_address || mgr?.email_hint || mgr?.name || '',
          };
          const prevMasterQuota = await loadMasterSubscriptionQuota(db, now);
          await db.run(
            UPSERT_SUBSCRIPTION_QUOTA_SQL,
            buildSubscriptionQuotaParams('master', mgr?.id || null, normWithLabel, now),
          );
          const settings = await loadSettings(db, envDefaults);
          const masterSubscriptionQuota = await loadMasterSubscriptionQuota(db, now);
          await recordPoolChanges(db, prevMasterQuota, masterSubscriptionQuota);
          await maybeAlertLowMasterQuota({ db, masterQuota: masterSubscriptionQuota, settings, now, fetchFn });
          if (masterSubscriptionQuota?.configured) {
            const todayBoard = await buildBoardPayload(db, { period: 'today', envDefaults, now });
            await reportQuotaChange({ db, board: todayBoard, prevMasterQuota, settings, now, fetchFn });
            if (todayBoard.summary.quotaMode === 'subscription') {
              const dayWin = getPeriodWindow('today', { now, timezoneOffsetMin: settings.timezoneOffsetMin });
              const weekWin = getPeriodWindow('7d', { now, timezoneOffsetMin: settings.timezoneOffsetMin });
              await maybeAlertMemberQuotaThresholds({
                db,
                todayBoard,
                targetMembers: todayBoard.members || [],
                settings,
                dateKey: dayWin.dateKey,
                weekKey: weekWin.dateKey,
                now,
                fetchFn,
              });
            }
          }
          return adminJsonRes({ ok: true, masterSubscriptionQuota });
        }

        if (request.method === 'DELETE' && path === '/api/admin/master-quota') {
          await runBatchedWrites(db, [{ sql: 'DELETE FROM subscription_quotas' }, { sql: 'DELETE FROM quota_pool_changes' }]);
          const masterSubscriptionQuota = await loadMasterSubscriptionQuota(db, now);
          return adminJsonRes({ ok: true, masterSubscriptionQuota });
        }

        if (request.method === 'POST' && path === '/api/admin/credits') {
          const body = await readJsonBody(request);
          const balance = Number(body.balance);
          if (!Number.isFinite(balance) || balance < 0) {
            return adminJsonRes({ error: 'Valid non-negative balance is required.' }, 400);
          }
          const note = String(body.note || '').trim().slice(0, 120);
          const id = randomId('crd');
          await db.run(
            'INSERT INTO credit_snapshots (id, balance, note, recorded_at) VALUES (?, ?, ?, ?)',
            [id, balance, note, now],
          );

          const settings = await loadSettings(db, envDefaults);
          const members = await db.all(
            'SELECT id, name, active, last_seen_at, expected_email_hash, last_account_status FROM members WHERE active = 1',
          );
          const reconciliation = await computeCreditsReconciliation(db, members, settings);

          if (reconciliation.unattributedWarning) {
            const offlineStr = reconciliation.offlineDuringWindow.map((x) => x.name).join(', ') || '无';
            const zeroOnlineStr = (reconciliation.zeroReportedOnlineDuringWindow || []).map((x) => x.name).join(', ') || '无';
            await sendDedupedAlert({
              db,
              alertKey: `credits:unattributed:${id}`,
              kind: 'credits.unattributed',
              title: `[${settings.boardTitle}] 共享 AI Credits 对账异常`,
              message: `共享池减少 ${reconciliation.deltaCredits} Credits（约 $${reconciliation.expectedUsdFromDrop.toFixed(2)}），同窗口全员仅上报 $${reconciliation.reportedUsd.toFixed(2)}。期间离线：${offlineStr}；期间在线但 0 上报：${zeroOnlineStr}`,
              settings,
              payload: { snapshotId: id, reconciliation },
              now,
              fetchFn,
            });
          }

          return adminJsonRes({ ok: true, id, balance, note, recordedAt: now, reconciliation }, 201);
        }

        const creditDeleteMatch = path.match(/^\/api\/admin\/credits\/([^/]+)$/);
        if (request.method === 'DELETE' && creditDeleteMatch) {
          const id = safeDecodeURIComponent(creditDeleteMatch[1]);
          await db.run('DELETE FROM credit_snapshots WHERE id = ?', [id]);
          return adminJsonRes({ ok: true, deleted: id });
        }

        if (request.method === 'POST' && path === '/api/admin/check-offline') {
          const report = await checkOfflineMembersAndAlert(db, { envDefaults, now, fetchFn });
          return adminJsonRes({ ok: true, ...report });
        }

        const integrityDeleteMatch = path.match(/^\/api\/admin\/integrity\/([^/]+)$/);
        if (request.method === 'DELETE' && integrityDeleteMatch) {
          const id = safeDecodeURIComponent(integrityDeleteMatch[1]);
          await db.run('DELETE FROM integrity_events WHERE id = ?', [id]);
          return adminJsonRes({ ok: true, deleted: id });
        }

        if (request.method === 'POST' && path === '/api/admin/integrity/clear') {
          await db.run('DELETE FROM integrity_events');
          try {
            await db.run('DELETE FROM quota_drop_snapshots');
          } catch {
            // Ignore when table not yet created.
          }
          return adminJsonRes({ ok: true, cleared: true });
        }

        if (request.method === 'POST' && path === '/api/admin/pricing-sync') {
          const body = await readJsonBody(request);
          const source = ['auto', 'models.dev', 'litellm'].includes(body?.source) ? body.source : 'auto';
          const res = await syncServerPricingCache(db, { source, force: true, now, fetchFn });
          return adminJsonRes(res, res.ok ? 200 : 502);
        }

        if (request.method === 'POST' && path === '/api/admin/webhook-test') {
          const settings = await loadSettings(db, envDefaults);
          const res = await dispatchWebhook({
            url: settings.webhookUrl,
            webhookType: settings.webhookType,
            title: `[${settings.boardTitle}] Webhook 测试通知`,
            message: 'agy-family 群告警通道配置成功！',
            payload: { kind: 'webhook.test' },
            fetchFn,
          });
          return adminJsonRes(res);
        }
      }

      return jsonRes({ error: 'Not found.' }, 404);
    };

    try {
      return withTransportHeaders(await handleRequest());
    } catch (err) {
      if (err instanceof HttpError) {
        const allowCors = !path.startsWith('/api/admin/') && !path.startsWith('/api/auth/');
        return withTransportHeaders(jsonRes({ error: err.message }, err.status, {}, { allowCors }));
      }
      return withTransportHeaders(jsonRes({ error: 'Internal server error.' }, 500, {}, { allowCors: false }));
    }
  };
}

export { checkOfflineMembersAndAlert, evaluateQuotaProgress, getPeriodWindow, resolveFamilyQuotas, syncServerPricingCache };
