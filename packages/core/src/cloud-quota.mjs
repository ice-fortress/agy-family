// Personal-account Antigravity quota via the same Cloud Code calls Cockpit Tools uses
// (jlcodes99/cockpit-tools src-tauri/src/modules/quota.rs):
//   POST {base}/v1internal:loadCodeAssist
//   POST {base}/v1internal:fetchAvailableModels
//   POST {base}/v1internal:retrieveUserQuotaSummary
// Auth is the signed-in account's own access token from the local agy credential file.
// Tokens and the OAuth client secret are never written to the quota cache, the sync payload, or logs.
// The installed-app client secret is NOT embedded here. Refresh uses AGY_OAUTH_CLIENT_SECRET
// (or client_secret already present in the local credential JSON) together with the public client id.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { hashEmailSha256, normalizeEmail, normalizeSha256Hex } from './account.mjs';
import {
  DEFAULT_QUOTA_PROBE_MIN_AGE_MS,
  ingestStatusLineQuotaPayload,
  readLocalQuotaCache,
} from './quota.mjs';

export const CLOUD_CODE_DAILY_BASE = 'https://daily-cloudcode-pa.googleapis.com';
export const CLOUD_CODE_PROD_BASE = 'https://cloudcode-pa.googleapis.com';
export const CLOUD_CODE_AUTOPUSH_BASE = 'https://autopush-cloudcode-pa.sandbox.googleapis.com';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
// Public OAuth client id of the Antigravity installed app (Cockpit Tools oauth.rs CLIENT_ID). Not a secret.
export const ANTIGRAVITY_OAUTH_CLIENT_ID = '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com';

const LOAD_CODE_ASSIST_PATH = 'v1internal:loadCodeAssist';
const ONBOARD_USER_PATH = 'v1internal:onboardUser';
const FETCH_AVAILABLE_MODELS_PATH = 'v1internal:fetchAvailableModels';
const QUOTA_SUMMARY_PATH = 'v1internal:retrieveUserQuotaSummary';
const DEFAULT_IDE_VERSION = '2.25.0';
const DEFAULT_CLOUD_CODE_CL = '1003475615';
const DEFAULT_NODE_CLIENT = '10.3.0';
const DEFAULT_GL_NODE = '22.21.1';
const TOKEN_REFRESH_SKEW_MS = 60_000;
const PERSONAL_QUOTA_SOURCE = 'cloud-code';

const BUCKET_ALIASES = Object.freeze({
  'gemini-5h': 'gemini-5h',
  'gemini:5h': 'gemini-5h',
  'gemini-weekly': 'gemini-weekly',
  'gemini:weekly': 'gemini-weekly',
  '3p-5h': '3p-5h',
  'claude:5h': '3p-5h',
  '3p-weekly': '3p-weekly',
  'claude:weekly': '3p-weekly',
});

function jetskiTokenPath(home) {
  return join(home, '.gemini', 'jetski-standalone-oauth-token');
}

function cloudOs(platform) {
  if (platform === 'darwin') return 'darwin';
  if (platform === 'win32') return 'windows';
  if (platform === 'linux') return 'linux';
  return 'linux';
}

function cloudArch(arch) {
  if (arch === 'arm64') return 'arm64';
  if (arch === 'x64' || arch === 'amd64') return 'amd64';
  return 'amd64';
}

function platformEnum(osName, archName) {
  const key = `${osName}/${archName}`;
  const table = {
    'darwin/amd64': 'DARWIN_AMD64',
    'darwin/arm64': 'DARWIN_ARM64',
    'linux/amd64': 'LINUX_AMD64',
    'linux/arm64': 'LINUX_ARM64',
    'windows/amd64': 'WINDOWS_AMD64',
  };
  return table[key] || 'PLATFORM_UNSPECIFIED';
}

function decodeJwtEmail(jwt) {
  if (typeof jwt !== 'string' || !jwt.includes('.')) return '';
  try {
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
    return normalizeEmail(claims?.email || '');
  } catch {
    return '';
  }
}

function decodeCredentialText(raw) {
  let text = String(raw || '').trim();
  if (!text) return null;
  const prefix = 'go-keyring-base64:';
  if (text.startsWith(prefix)) {
    try {
      text = Buffer.from(text.slice(prefix.length), 'base64').toString('utf8').trim();
    } catch {
      return null;
    }
  }
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function expiryMsFromToken(token) {
  if (!token || typeof token !== 'object') return null;
  const raw = token.expiry || token.expires_at || token.expiresAt || null;
  if (raw) {
    const ms = typeof raw === 'number' ? (raw < 1e12 ? raw * 1000 : raw) : Date.parse(String(raw));
    if (Number.isFinite(ms) && ms > 86_400_000) return ms;
  }
  return null;
}

export function parseAntigravityCredential(raw) {
  const parsed = typeof raw === 'string' ? decodeCredentialText(raw) : raw;
  if (!parsed || typeof parsed !== 'object') return null;
  const token = parsed.token && typeof parsed.token === 'object' ? parsed.token : parsed;
  const accessToken = String(token.access_token || token.accessToken || '').trim();
  const refreshToken = String(token.refresh_token || token.refreshToken || '').trim();
  const email =
    normalizeEmail(parsed.id_token_email || parsed.email || token.email || token.id_token_email || '') ||
    decodeJwtEmail(parsed.id_token || token.id_token || '');
  const clientId = String(parsed.client_id || token.client_id || '').trim();
  const clientSecret = String(parsed.client_secret || token.client_secret || '').trim();
  return {
    accessToken,
    refreshToken,
    expiresAtMs: expiryMsFromToken(token),
    email,
    emailHash: email ? hashEmailSha256(email) : '',
    clientId,
    clientSecret,
  };
}

export function readLocalAntigravityCredential({ home = homedir() } = {}) {
  const filePath = jetskiTokenPath(home);
  if (!existsSync(filePath)) return null;
  try {
    return parseAntigravityCredential(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function selectCloudCodeBaseUrl({
  isGcpTos = false,
  projectId = '',
  env = process.env,
} = {}) {
  const override = String(env?.ANTIGRAVITY_CLOUD_CODE_URL_OVERRIDE || '').trim();
  if (override) return override.replace(/\/+$/, '');
  const project = String(projectId || '').trim();
  if (isGcpTos && project && project !== 'aicode-consumers') return CLOUD_CODE_PROD_BASE;
  const internal = /^(1|true|yes|on)$/i.test(String(env?.ANTIGRAVITY_IS_GOOGLE_INTERNAL || ''));
  const quality = String(env?.ANTIGRAVITY_APP_QUALITY || '').trim().toLowerCase();
  if (internal && (quality === 'insider' || quality === 'dev')) return CLOUD_CODE_AUTOPUSH_BASE;
  return CLOUD_CODE_DAILY_BASE;
}

function tierId(tier) {
  if (!tier || typeof tier !== 'object') return '';
  for (const key of ['id', 'clientExperienceTag', 'name', 'description']) {
    const value = String(tier[key] || '').trim();
    if (value) return value;
  }
  return '';
}

function cleanProjectId(value) {
  if (!value) return '';
  if (typeof value === 'string') {
    const id = value.trim();
    return id && id !== 'aicode-consumers' ? id : '';
  }
  if (typeof value === 'object') return cleanProjectId(value.id || value.projectId || '');
  return '';
}

export function mapCloudCodeQuotaSummary(summary) {
  const buckets = {};
  const groups = Array.isArray(summary?.groups) ? summary.groups : [];
  const loose = Array.isArray(summary?.buckets) ? summary.buckets : [];
  const seen = [];
  for (const group of groups) {
    const list = Array.isArray(group?.buckets) ? group.buckets : [];
    for (const bucket of list) seen.push(bucket);
  }
  for (const bucket of loose) seen.push(bucket);
  for (const bucket of seen) {
    if (!bucket || typeof bucket !== 'object') continue;
    const rawId = String(bucket.bucketId || bucket.bucket_id || bucket.id || '').trim();
    const canonical = BUCKET_ALIASES[rawId.toLowerCase()] || BUCKET_ALIASES[rawId] || '';
    if (!canonical || buckets[canonical]) continue;
    const fraction = bucket.remainingFraction ?? bucket.remaining_fraction;
    if (fraction === undefined || fraction === null || fraction === '') continue;
    const reset = bucket.resetTime || bucket.reset_time || '';
    buckets[canonical] = {
      remaining_fraction: fraction,
      ...(reset ? { reset_time: reset } : {}),
    };
  }
  return buckets;
}

function loadCodeAssistUserAgent(platform, arch) {
  const osName = cloudOs(platform);
  const archName = cloudArch(arch);
  return `antigravity/${DEFAULT_IDE_VERSION} ${osName}/${archName} google-api-nodejs-client/${DEFAULT_NODE_CLIENT}`;
}

function cloudCodeUserAgent(platform, arch) {
  const osName = cloudOs(platform);
  const archName = cloudArch(arch);
  return `antigravity/${DEFAULT_IDE_VERSION} (aidev_client; os_type=${osName}; arch=${archName}; cl=${DEFAULT_CLOUD_CODE_CL})`;
}

function buildMetadata(platform, arch, projectId) {
  const osName = cloudOs(platform);
  const archName = cloudArch(arch);
  const metadata = {
    ideName: 'antigravity',
    ideType: 'ANTIGRAVITY',
    ideVersion: DEFAULT_IDE_VERSION,
    pluginVersion: '0.6.12',
    platform: platformEnum(osName, archName),
    updateChannel: 'stable',
    pluginType: 'GEMINI',
  };
  const project = cleanProjectId(projectId);
  if (project) metadata.duetProject = project;
  return metadata;
}

function buildLoadCodeAssistBody(platform, arch, projectId) {
  const body = {
    metadata: buildMetadata(platform, arch, projectId),
    mode: 'FULL_ELIGIBILITY_CHECK',
  };
  const project = cleanProjectId(projectId);
  if (project) body.cloudaicompanionProject = project;
  return body;
}

async function postJson(fetchFn, url, { accessToken, userAgent, body, extraHeaders = {}, timeoutMs = 15_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'User-Agent': userAgent,
        Accept: '*/*',
        ...extraHeaders,
      },
      body: JSON.stringify(body ?? {}),
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

function resolveOauthClient({ credential, oauthClientId = '', oauthClientSecret = '', env = process.env } = {}) {
  const clientId =
    String(oauthClientId || credential?.clientId || env?.AGY_OAUTH_CLIENT_ID || ANTIGRAVITY_OAUTH_CLIENT_ID).trim();
  const clientSecret = String(oauthClientSecret || credential?.clientSecret || env?.AGY_OAUTH_CLIENT_SECRET || '').trim();
  return { clientId, clientSecret };
}

async function refreshAccessToken({ refreshToken, clientId, clientSecret, fetchFn, timeoutMs = 15_000 }) {
  if (!refreshToken || !clientId || !clientSecret) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': `antigravity/${DEFAULT_IDE_VERSION}`,
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    const accessToken = String(json?.access_token || '').trim();
    return accessToken ? { accessToken } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function cacheIsFresh(home, expectedEmailHash, now, minAgeMs) {
  const cache = readLocalQuotaCache({ home });
  if (!cache?.accounts) return false;
  const key = normalizeSha256Hex(expectedEmailHash) || cache.lastAccountKey || '';
  const slot = (key && cache.accounts[key]) || null;
  const obs = Number(slot?.observedAt || slot?.updatedAt || 0);
  return Boolean(obs > 0 && now - obs < minAgeMs && slot?.source === PERSONAL_QUOTA_SOURCE);
}

function pickOnboardTier(allowed, subscriptionTier) {
  if (!Array.isArray(allowed)) return subscriptionTier || '';
  const def = allowed.find((tier) => tier?.isDefault && tier?.id);
  if (def?.id) return String(def.id);
  const first = allowed.find((tier) => tier?.id);
  if (first?.id) return String(first.id);
  return subscriptionTier || (allowed.length ? 'LEGACY' : '');
}

async function maybeOnboard({ fetchFn, baseUrl, accessToken, userAgent, tierId, projectId, platform, arch }) {
  if (!tierId) return '';
  const body = {
    tierId,
    metadata: buildMetadata(platform, arch, projectId),
  };
  const project = cleanProjectId(projectId);
  if (project) body.cloudaicompanionProject = project;
  const res = await postJson(fetchFn, `${baseUrl}/${ONBOARD_USER_PATH}`, { accessToken, userAgent, body });
  if (!res.ok || !res.json) return '';
  let data = res.json;
  if (!data.done && data.name) {
    const op = String(data.name).trim().replace(/^\/+/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const poll = await fetchFn(`${baseUrl}/v1internal/${op}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'User-Agent': userAgent,
        },
        signal: controller.signal,
      });
      if (poll.ok) {
        try {
          data = await poll.json();
        } catch {
          data = null;
        }
      }
    } catch {
      return '';
    } finally {
      clearTimeout(timer);
    }
  }
  if (data?.done) return cleanProjectId(data.response?.cloudaicompanionProject);
  return '';
}

export async function fetchPersonalCloudCodeQuota({
  accessToken,
  fetchFn = globalThis.fetch,
  preferredProjectId = '',
  isGcpTos = false,
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  timeoutMs = 15_000,
} = {}) {
  if (!accessToken) return { ok: false, reason: 'no-cli-login', buckets: null, planTier: '', projectId: '' };

  let projectId = cleanProjectId(preferredProjectId);
  let gcpTos = Boolean(isGcpTos);
  let baseUrl = selectCloudCodeBaseUrl({ isGcpTos: gcpTos, projectId, env });
  const loadUa = loadCodeAssistUserAgent(platform, arch);
  const quotaUa = cloudCodeUserAgent(platform, arch);

  const loaded = await postJson(fetchFn, `${baseUrl}/${LOAD_CODE_ASSIST_PATH}`, {
    accessToken,
    userAgent: loadUa,
    body: buildLoadCodeAssistBody(platform, arch, projectId),
    extraHeaders: { 'x-goog-api-client': `gl-node/${DEFAULT_GL_NODE}` },
    timeoutMs,
  });
  if (loaded.status === 401) return { ok: false, reason: 'unauthorized', buckets: null, planTier: '', projectId };
  if (!loaded.ok && loaded.status !== 403) {
    return { ok: false, reason: loaded.status ? `http-${loaded.status}` : 'network', buckets: null, planTier: '', projectId };
  }

  const paid = loaded.json?.paidTier || null;
  const current = loaded.json?.currentTier || null;
  const planTier = tierId(paid) || tierId(current);
  const detectedGcp = current?.usesGcpTos;
  if (typeof detectedGcp === 'boolean') gcpTos = detectedGcp;
  const responseProject = cleanProjectId(loaded.json?.cloudaicompanionProject);
  if (responseProject) projectId = responseProject;
  if (!projectId && loaded.ok) {
    const tier = pickOnboardTier(loaded.json?.allowedTiers, planTier);
    try {
      const onboarded = await maybeOnboard({
        fetchFn,
        baseUrl,
        accessToken,
        userAgent: loadUa,
        tierId: tier,
        projectId,
        platform,
        arch,
      });
      if (onboarded) projectId = onboarded;
    } catch {
      // Quota summary still accepts an empty project body.
    }
  }

  baseUrl = selectCloudCodeBaseUrl({ isGcpTos: gcpTos && Boolean(projectId), projectId, env });
  const quotaBody = projectId ? { project: projectId } : {};

  const models = await postJson(fetchFn, `${baseUrl}/${FETCH_AVAILABLE_MODELS_PATH}`, {
    accessToken,
    userAgent: quotaUa,
    body: quotaBody,
    timeoutMs,
  });
  if (models.status === 401) return { ok: false, reason: 'unauthorized', buckets: null, planTier, projectId };

  const summary = await postJson(fetchFn, `${baseUrl}/${QUOTA_SUMMARY_PATH}`, {
    accessToken,
    userAgent: quotaUa,
    body: quotaBody,
    timeoutMs,
  });
  if (summary.status === 401) return { ok: false, reason: 'unauthorized', buckets: null, planTier, projectId };
  if (!summary.ok) {
    return {
      ok: false,
      reason: summary.status === 403 || models.status === 403 ? 'forbidden' : summary.status ? `http-${summary.status}` : 'network',
      buckets: null,
      planTier,
      projectId,
    };
  }

  const buckets = mapCloudCodeQuotaSummary(summary.json);
  if (!buckets || Object.keys(buckets).length === 0) {
    return { ok: false, reason: 'empty-quota', buckets: null, planTier, projectId };
  }
  return { ok: true, reason: 'captured', buckets, planTier, projectId };
}

function tokenNeedsRefresh(credential, now) {
  if (!credential?.expiresAtMs) return false;
  return credential.expiresAtMs <= now + TOKEN_REFRESH_SKEW_MS;
}

export async function syncPersonalAccountQuota({
  home = homedir(),
  expectedEmailHash = '',
  now = Date.now(),
  force = false,
  minAgeMs = DEFAULT_QUOTA_PROBE_MIN_AGE_MS,
  fetchFn = globalThis.fetch,
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  oauthClientId = '',
  oauthClientSecret = '',
  credential = undefined,
} = {}) {
  const expected = normalizeSha256Hex(expectedEmailHash);
  if (!force && cacheIsFresh(home, expected, now, minAgeMs)) {
    return { captured: false, reason: 'cache-fresh', quota: null };
  }

  const cred = credential !== undefined ? credential : readLocalAntigravityCredential({ home });
  if (!cred || (!cred.accessToken && !cred.refreshToken)) {
    return { captured: false, reason: 'no-cli-login', quota: null };
  }
  if (expected && cred.emailHash && cred.emailHash !== expected) {
    return { captured: false, reason: 'account-mismatch', quota: null };
  }
  if (expected && !cred.emailHash) {
    return { captured: false, reason: 'email-unknown', quota: null };
  }

  const oauth = resolveOauthClient({ credential: cred, oauthClientId, oauthClientSecret, env });
  let accessToken = cred.accessToken;
  const refreshIfPossible = async () => {
    if (!cred.refreshToken || !oauth.clientSecret) return '';
    const refreshed = await refreshAccessToken({
      refreshToken: cred.refreshToken,
      clientId: oauth.clientId,
      clientSecret: oauth.clientSecret,
      fetchFn,
    });
    return refreshed?.accessToken || '';
  };

  if (!accessToken || tokenNeedsRefresh(cred, now)) {
    accessToken = await refreshIfPossible();
    if (!accessToken) return { captured: false, reason: 'token-expired', quota: null };
  }

  let fetched;
  try {
    fetched = await fetchPersonalCloudCodeQuota({
      accessToken,
      fetchFn,
      env,
      platform,
      arch,
    });
    if (fetched.reason === 'unauthorized') {
      const retried = await refreshIfPossible();
      if (retried && retried !== accessToken) {
        fetched = await fetchPersonalCloudCodeQuota({
          accessToken: retried,
          fetchFn,
          env,
          platform,
          arch,
        });
      }
    }
  } catch {
    return { captured: false, reason: 'network', quota: null };
  }
  if (!fetched.ok) return { captured: false, reason: fetched.reason || 'empty-quota', quota: null };

  const ingested = ingestStatusLineQuotaPayload(
    {
      email: cred.email || '',
      plan_tier: fetched.planTier || '',
      quota: fetched.buckets,
    },
    { home, now, source: PERSONAL_QUOTA_SOURCE },
  );
  return {
    captured: Boolean(ingested.captured),
    reason: ingested.captured ? 'captured' : 'empty-quota',
    matchedMaster: Boolean(ingested.matchedMaster),
    quota: ingested.quota || null,
  };
}
