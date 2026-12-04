-- Advanced anti-tamper: per-conversation anonymous session odometer + multi-drop correlation snapshots
ALTER TABLE device_odometers ADD COLUMN session_watermarks_json TEXT;

CREATE TABLE IF NOT EXISTS quota_drop_snapshots (
  id TEXT PRIMARY KEY,
  pool TEXT NOT NULL,
  mode TEXT NOT NULL,
  drop_pct REAL NOT NULL,
  remaining_pct REAL NOT NULL,
  reported_usd REAL NOT NULL DEFAULT 0,
  member_states_json TEXT NOT NULL,
  detected_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quota_drop_snapshots_time ON quota_drop_snapshots (detected_at DESC);
