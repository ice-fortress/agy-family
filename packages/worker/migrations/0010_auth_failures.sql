CREATE TABLE IF NOT EXISTS auth_failures (
  bucket TEXT PRIMARY KEY,
  failures INTEGER NOT NULL,
  last_failure_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_failures_time ON auth_failures (last_failure_at);
