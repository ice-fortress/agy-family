CREATE TABLE IF NOT EXISTS device_sync_coverage (
  member_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  through_at INTEGER NOT NULL,
  PRIMARY KEY (member_id, device_id)
);
CREATE TABLE IF NOT EXISTS quota_pool_changes (
  pool TEXT PRIMARY KEY,
  remaining_pct REAL NOT NULL,
  reset_at INTEGER,
  observed_at INTEGER NOT NULL,
  previous_pct REAL,
  previous_at INTEGER
);
