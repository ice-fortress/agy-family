// Pure sync-interval policy shared by the Worker, the Node server, and clients.
// No node:* imports: Cloudflare Workers bundle this file.

export const DEFAULT_SYNC_INTERVAL_SECONDS = 180;
export const MIN_SYNC_INTERVAL_SECONDS = 60;
export const MAX_SYNC_INTERVAL_SECONDS = 3600;

export function clampSyncIntervalSeconds(value, fallback = DEFAULT_SYNC_INTERVAL_SECONDS) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(MIN_SYNC_INTERVAL_SECONDS, Math.min(MAX_SYNC_INTERVAL_SECONDS, Math.round(n)));
}
