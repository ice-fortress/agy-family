// Read-only scanner for Antigravity Desktop IDE and CLI conversation SQLite databases.
// Supports both Node.js built-in `node:sqlite` and a pluggable WASM reader (e.g. `sql.js`)
// so the VS Code / Antigravity Desktop Extension runs identically across macOS, Windows, and Linux.

import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseStepUsageMetadata } from './protobuf.mjs';
import { readSqliteFileWithWal } from './wal.mjs';

// Include completed (3), context-compacted/cleared (5), cancelled (6), and error-with-usage (7) turns.
// Antigravity transitions older completed turns from status=3 -> status=5 during automatic context
// compaction while keeping their exact billed usage metadata intact; excluding status=5 both drops
// historical usage and causes false bucket-rollback / odometer-shrink alarms.
export const SCAN_CACHE_VERSION = 3;
const STEP_USAGE_SQL =
  'SELECT metadata FROM steps WHERE step_type = 15 AND status IN (3, 5, 6, 7) AND metadata IS NOT NULL';

export function defaultConversationRoots(home = homedir()) {
  return [
    { source: 'desktop', dir: join(home, '.gemini', 'antigravity', 'conversations') },
    { source: 'cli', dir: join(home, '.gemini', 'antigravity-cli', 'conversations') },
  ];
}

export async function createNodeSqliteReader() {
  try {
    const { DatabaseSync } = await import('node:sqlite');
    return {
      name: 'node:sqlite',
      readStepMetadata(filePath) {
        let db;
        try {
          db = new DatabaseSync(filePath, { readOnly: true });
          const rows = db.prepare(STEP_USAGE_SQL).all();
          return rows.map((r) => r.metadata).filter(Boolean);
        } finally {
          try {
            db?.close();
          } catch {
            // Ignore close errors.
          }
        }
      },
    };
  } catch {
    return null;
  }
}

export function createSqlJsReader(SQL) {
  if (!SQL || typeof SQL.Database !== 'function') {
    throw new Error('Expected an initialized sql.js module with a Database constructor.');
  }
  return {
    name: 'sql.js',
    readStepMetadata(filePath) {
      let db;
      try {
        const bytes = readSqliteFileWithWal(filePath);
        db = new SQL.Database(bytes);
        const res = db.exec(STEP_USAGE_SQL);
        if (!Array.isArray(res) || res.length === 0) return [];
        const rows = [];
        for (const row of res[0].values || []) {
          if (row && row[0] instanceof Uint8Array) rows.push(row[0]);
        }
        return rows;
      } finally {
        try {
          db?.close();
        } catch {
          // Ignore close errors.
        }
      }
    },
  };
}

export async function scanLocalUsage({
  home = homedir(),
  roots = null,
  sourceFilter = 'all',
  reader = null,
  fileCache = null,
} = {}) {
  const activeReader = reader || (await createNodeSqliteReader());
  if (!activeReader) {
    return {
      supported: false,
      complete: false,
      reader: null,
      entries: [],
      scannedDbs: 0,
      cachedDbs: 0,
      nextCache: fileCache || {},
    };
  }

  const targetRoots = (roots || defaultConversationRoots(home)).filter(
    (r) => sourceFilter === 'all' || r.source === sourceFilter,
  );

  const prevCache = fileCache && typeof fileCache === 'object' ? fileCache : {};
  const nextCache = {};
  const entries = [];
  const fileSummaries = [];
  let scannedDbs = 0;
  let cachedDbs = 0;
  let totalDbFiles = 0;
  let readableRoots = 0;
  let complete = true;

  const recordFileSummary = (source, file, list) => {
    if (!Array.isArray(list) || list.length === 0) return;
    let tokens = 0;
    let lastTsMs = 0;
    for (const item of list) {
      tokens += (Number(item.input) || 0) + (Number(item.output) || 0) + (Number(item.cacheRead) || 0);
      const ts = Number(item.ts) || 0;
      if (ts > lastTsMs) lastTsMs = ts;
    }
    fileSummaries.push({ source, file, steps: list.length, tokens, lastTsMs });
  };

  for (const { source, dir } of targetRoots) {
    let filenames = [];
    try {
      filenames = readdirSync(dir).filter((f) => f.endsWith('.db'));
      readableRoots++;
    } catch (err) {
      if (err.code !== 'ENOENT') complete = false;
      continue;
    }
    totalDbFiles += filenames.length;

    for (const file of filenames) {
      const fullPath = join(dir, file);
      let stat;
      try {
        stat = statSync(fullPath);
      } catch {
        complete = false;
        continue;
      }

      let walMtimeMs = 0;
      let walSize = 0;
      const walPath = `${fullPath}-wal`;
      try {
        const wStat = statSync(walPath);
        walMtimeMs = wStat.mtimeMs;
        walSize = wStat.size;
      } catch (err) {
        if (err.code !== 'ENOENT') complete = false;
      }

      const cached = prevCache[fullPath];
      if (
        cached &&
        cached.v === SCAN_CACHE_VERSION &&
        cached.mtimeMs === stat.mtimeMs &&
        cached.size === stat.size &&
        (cached.walMtimeMs ?? 0) === walMtimeMs &&
        (cached.walSize ?? 0) === walSize &&
        Array.isArray(cached.entries)
      ) {
        nextCache[fullPath] = cached;
        cachedDbs += 1;
        for (const item of cached.entries) entries.push(item);
        recordFileSummary(source, file, cached.entries);
        continue;
      }

      const dbEntries = [];
      let readOk = false;
      try {
        const blobs = activeReader.readStepMetadata(fullPath);
        scannedDbs += 1;
        readOk = true;
        for (const blob of blobs) {
          const parsed = parseStepUsageMetadata(blob, { source, onUnreadable: () => { readOk = false; complete = false; } });
          if (parsed) dbEntries.push(parsed);
        }
      } catch {
        complete = false;
        // Skip locked, partial, or non-conversation DB files safely; keep prior cached entries if any.
        if (cached && Array.isArray(cached.entries)) {
          nextCache[fullPath] = cached;
          for (const item of cached.entries) entries.push(item);
          recordFileSummary(source, file, cached.entries);
          continue;
        }
      }

      if (readOk) {
        nextCache[fullPath] = {
          v: SCAN_CACHE_VERSION,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          walMtimeMs,
          walSize,
          entries: dbEntries,
        };
      }
      for (const item of dbEntries) entries.push(item);
      recordFileSummary(source, file, dbEntries);
    }
  }

  let allTimeTokens = 0;
  for (const e of entries) {
    allTimeTokens += (Number(e.input) || 0) + (Number(e.output) || 0) + (Number(e.cacheRead) || 0);
  }

  return {
    supported: true,
    readFailed: !complete,
    complete: complete && readableRoots > 0 && sourceFilter === 'all',
    reader: activeReader.name,
    entries,
    scannedDbs,
    cachedDbs,
    odometer: {
      dbFiles: totalDbFiles,
      allTimeSteps: entries.length,
      allTimeTokens,
    },
    fileSummaries,
    nextCache,
  };
}
