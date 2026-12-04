// Compact invite URI encoder/decoder: agyfam://join?d=<base64url-json>
// Allows non-technical Desktop IDE members to join a family board with a single copy-paste.

export const INVITE_SCHEME = 'agyfam://join';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toBase64Url(str) {
  const bytes = textEncoder.encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(b64) {
  const norm = String(b64 || '').replaceAll('-', '+').replaceAll('_', '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const binary = atob(norm + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return textDecoder.decode(bytes);
}

const BLOCKED_BOARD_HOST_PATTERNS = [
  /^metadata$/i,
  /^metadata\.goog$/i,
  /^metadata\.google\.internal$/i,
  /^instance-data$/i,
  /^169\.254\./,
  /^fe[89ab][0-9a-f]:/i,
  /^::ffff:(169\.254\.|a9fe:)/i,
];

export function normalizeBaseUrl(rawUrl) {
  const s = String(rawUrl || '').trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error(`Invalid board URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Board URL must use http:// or https:// (got ${parsed.protocol})`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Board URL must be a base URL without credentials, a query, or a fragment.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host || BLOCKED_BOARD_HOST_PATTERNS.some((re) => re.test(host))) {
    throw new Error(`Board URL cannot target link-local or cloud metadata host: ${parsed.hostname}`);
  }
  return (parsed.origin + parsed.pathname).replace(/\/+$/, '');
}

export function sameBoardUrl(a, b) {
  if (!a || !b) return false;
  try {
    return normalizeBaseUrl(a) === normalizeBaseUrl(b);
  } catch {
    return false;
  }
}

export function encodeInviteUri({
  url,
  token,
  memberName = '',
  boardTitle = '',
  viewKey = '',
  expectedEmailHash = '',
}) {
  const cleanUrl = normalizeBaseUrl(url);
  const cleanToken = String(token || '').trim();
  if (!cleanToken) throw new Error('Invite token is required.');
  const cleanViewKey = String(viewKey || '').trim().slice(0, 120);
  const cleanEmailHash = /^[a-f0-9]{64}$/i.test(String(expectedEmailHash || '').trim())
    ? String(expectedEmailHash).trim().toLowerCase()
    : '';
  const payload = {
    v: 1,
    u: cleanUrl,
    t: cleanToken,
    ...(memberName ? { m: String(memberName).trim().slice(0, 40) } : {}),
    ...(boardTitle ? { b: String(boardTitle).trim().slice(0, 60) } : {}),
    ...(cleanViewKey ? { k: cleanViewKey } : {}),
    ...(cleanEmailHash ? { e: cleanEmailHash } : {}),
  };
  return `${INVITE_SCHEME}?d=${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeInviteInput(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) throw new Error('Invite code cannot be empty.');

  // Format 1: agyfam://join?d=<base64url>
  if (text.startsWith('agyfam://')) {
    let parsedUrl;
    try {
      parsedUrl = new URL(text);
    } catch {
      throw new Error('Malformed agyfam:// invite URI.');
    }
    const encoded = parsedUrl.searchParams.get('d');
    if (!encoded) throw new Error('Invite URI is missing payload parameter "d".');
    let obj;
    try {
      obj = JSON.parse(fromBase64Url(encoded));
    } catch {
      throw new Error('Invite URI payload could not be decoded.');
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('Invite URI payload must be a JSON object.');
    }
    const viewKey = String(obj.k || obj.viewKey || '').trim();
    const expectedEmailHash = /^[a-f0-9]{64}$/i.test(String(obj.e || obj.expectedEmailHash || '').trim())
      ? String(obj.e || obj.expectedEmailHash).trim().toLowerCase()
      : '';
    return {
      url: normalizeBaseUrl(obj.u),
      token: String(obj.t || '').trim(),
      memberName: String(obj.m || '').trim(),
      boardTitle: String(obj.b || '').trim(),
      ...(viewKey ? { viewKey } : {}),
      ...(expectedEmailHash ? { expectedEmailHash } : {}),
    };
  }

  // Format 2: Raw JSON object { url, token }
  if (text.startsWith('{')) {
    let obj;
    try {
      obj = JSON.parse(text);
    } catch {
      throw new Error('Malformed JSON invite payload.');
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('Invite payload must be a JSON object.');
    }
    const viewKey = String(obj.viewKey || obj.k || '').trim();
    const expectedEmailHash = /^[a-f0-9]{64}$/i.test(String(obj.expectedEmailHash || obj.e || '').trim())
      ? String(obj.expectedEmailHash || obj.e).trim().toLowerCase()
      : '';
    return {
      url: normalizeBaseUrl(obj.url || obj.u),
      token: String(obj.token || obj.t || '').trim(),
      memberName: String(obj.memberName || obj.m || '').trim(),
      boardTitle: String(obj.boardTitle || obj.b || '').trim(),
      ...(viewKey ? { viewKey } : {}),
      ...(expectedEmailHash ? { expectedEmailHash } : {}),
    };
  }

  // Format 3: Space-separated "<url> <token> [viewKey]"
  const parts = text.split(/\s+/);
  if (parts.length >= 2 && /^https?:\/\//i.test(parts[0])) {
    const viewKey = parts[2] ? parts[2].trim() : '';
    return {
      url: normalizeBaseUrl(parts[0]),
      token: parts[1].trim(),
      memberName: '',
      boardTitle: '',
      ...(viewKey ? { viewKey } : {}),
    };
  }

  throw new Error('Unrecognized invite format. Paste the agyfam://join?... code from your family manager.');
}
