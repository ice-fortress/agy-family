// Pure-JS read-only SQLite WAL (Write-Ahead Log) frame merger.
// Allows WASM sql.js (which loads a single in-memory buffer) to see live uncommitted-to-main-db
// WAL transactions from actively running Antigravity Desktop IDE & CLI conversations without
// modifying or locking the source database files.
// Reference: https://www.sqlite.org/fileformat2.html#walformat

import { existsSync, readFileSync } from 'node:fs';

const WAL_MAGIC_LE = 0x377f0682;
const WAL_MAGIC_BE = 0x377f0683;
const WAL_FORMAT_VERSION = 3007000;
const WAL_HEADER_SIZE = 32;
const WAL_FRAME_HEADER_SIZE = 24;
const MAX_WAL_OUTPUT_BYTES = 256 * 1024 * 1024;

function readU32(view, offset, littleEndian) {
  return view.getUint32(offset, littleEndian);
}

function walChecksumBytes(bytes, offset, length, bigEndian, s0Init, s1Init) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, length);
  const littleEndian = !bigEndian;
  let s0 = s0Init >>> 0;
  let s1 = s1Init >>> 0;
  for (let i = 0; i + 8 <= length; i += 8) {
    const x0 = readU32(view, i, littleEndian);
    const x1 = readU32(view, i + 4, littleEndian);
    s0 = (s0 + x0 + s1) >>> 0;
    s1 = (s1 + x1 + s0) >>> 0;
  }
  return [s0, s1];
}

function readDbPageSize(dbBytes) {
  if (!dbBytes || dbBytes.length < 100) return 0;
  const view = new DataView(dbBytes.buffer, dbBytes.byteOffset, 100);
  const raw = view.getUint16(16, false);
  if (raw === 1) return 65536;
  if (raw >= 512 && (raw & (raw - 1)) === 0) return raw;
  return 0;
}

/**
 * Merges valid committed WAL frames onto a copy of a SQLite database buffer in memory.
 * Also clears the WAL header version flags (bytes 18..19 -> 1,1) on the in-memory copy so
 * single-buffer SQLite readers (like sql.js) can query the snapshot without a VFS shm/wal layer.
 */
export function mergeSqliteWalBuffers(dbBytes, walBytes) {
  if (!(dbBytes instanceof Uint8Array) || dbBytes.length < 100) return dbBytes;

  const pageSize = readDbPageSize(dbBytes);
  if (!pageSize) return dbBytes;

  // Always work on an isolated copy if we need to normalize WAL header flags or apply frames.
  const hasWalFlag = dbBytes[18] === 2 || dbBytes[19] === 2;

  if (!(walBytes instanceof Uint8Array) || walBytes.length < WAL_HEADER_SIZE) {
    if (!hasWalFlag) return dbBytes;
    const copy = new Uint8Array(dbBytes);
    copy[18] = 1;
    copy[19] = 1;
    return copy;
  }

  const walView = new DataView(walBytes.buffer, walBytes.byteOffset, walBytes.byteLength);
  const magic = walView.getUint32(0, false);
  if (magic !== WAL_MAGIC_LE && magic !== WAL_MAGIC_BE) {
    if (!hasWalFlag) return dbBytes;
    const copy = new Uint8Array(dbBytes);
    copy[18] = 1;
    copy[19] = 1;
    return copy;
  }

  const bigEndianChecksum = magic === WAL_MAGIC_BE;
  const formatVersion = walView.getUint32(4, false);
  const walPageSize = walView.getUint32(8, false);
  if (formatVersion !== WAL_FORMAT_VERSION || walPageSize !== pageSize) {
    if (!hasWalFlag) return dbBytes;
    const copy = new Uint8Array(dbBytes);
    copy[18] = 1;
    copy[19] = 1;
    return copy;
  }

  const salt1 = walView.getUint32(16, false);
  const salt2 = walView.getUint32(20, false);
  const headerCsum0 = walView.getUint32(24, false);
  const headerCsum1 = walView.getUint32(28, false);
  const [calcH0, calcH1] = walChecksumBytes(walBytes, 0, 24, bigEndianChecksum, 0, 0);
  if (calcH0 !== headerCsum0 || calcH1 !== headerCsum1) {
    if (!hasWalFlag) return dbBytes;
    const copy = new Uint8Array(dbBytes);
    copy[18] = 1;
    copy[19] = 1;
    return copy;
  }

  const frameSize = WAL_FRAME_HEADER_SIZE + pageSize;
  let s0 = calcH0;
  let s1 = calcH1;
  let pending = [];
  const committedPages = new Map();
  let finalDbPages = Math.floor(dbBytes.length / pageSize);

  for (let offset = WAL_HEADER_SIZE; offset + frameSize <= walBytes.length; offset += frameSize) {
    const pageNumber = walView.getUint32(offset, false);
    const dbSizeAfterCommit = walView.getUint32(offset + 4, false);
    const fSalt1 = walView.getUint32(offset + 8, false);
    const fSalt2 = walView.getUint32(offset + 12, false);
    const fCsum0 = walView.getUint32(offset + 16, false);
    const fCsum1 = walView.getUint32(offset + 20, false);

    if (pageNumber === 0 || fSalt1 !== salt1 || fSalt2 !== salt2) {
      break;
    }

    const [t0, t1] = walChecksumBytes(walBytes, offset, 8, bigEndianChecksum, s0, s1);
    const [nextS0, nextS1] = walChecksumBytes(walBytes, offset + WAL_FRAME_HEADER_SIZE, pageSize, bigEndianChecksum, t0, t1);
    if (nextS0 !== fCsum0 || nextS1 !== fCsum1) {
      break;
    }

    s0 = nextS0;
    s1 = nextS1;
    pending.push({ pageNumber, dataOffset: offset + WAL_FRAME_HEADER_SIZE });

    if (dbSizeAfterCommit > 0) {
      for (const frame of pending) {
        committedPages.set(frame.pageNumber, frame.dataOffset);
      }
      finalDbPages = dbSizeAfterCommit;
      pending = [];
    }
  }

  if (committedPages.size === 0) {
    if (!hasWalFlag) return dbBytes;
    const copy = new Uint8Array(dbBytes);
    copy[18] = 1;
    copy[19] = 1;
    return copy;
  }

  const maxAllowedOutBytes = Math.min(
    MAX_WAL_OUTPUT_BYTES,
    Math.max(dbBytes.length, 0) + walBytes.length + pageSize * 16,
  );
  const outLen = Math.max(finalDbPages * pageSize, pageSize);
  if (!Number.isSafeInteger(outLen) || outLen <= 0 || outLen > maxAllowedOutBytes) {
    if (!hasWalFlag) return dbBytes;
    const copy = new Uint8Array(dbBytes);
    copy[18] = 1;
    copy[19] = 1;
    return copy;
  }
  const out = new Uint8Array(outLen);
  out.set(dbBytes.subarray(0, Math.min(dbBytes.length, outLen)), 0);

  for (const [pageNumber, dataOffset] of committedPages.entries()) {
    if (pageNumber < 1 || pageNumber > finalDbPages) continue;
    const dest = (pageNumber - 1) * pageSize;
    if (dest + pageSize <= out.length) {
      out.set(walBytes.subarray(dataOffset, dataOffset + pageSize), dest);
    }
  }

  // Normalize in-memory header to legacy journal mode so single-buffer WASM SQLite reads cleanly.
  if (out.length >= 20) {
    out[18] = 1;
    out[19] = 1;
  }

  return out;
}

export function readSqliteFileWithWal(filePath) {
  const dbBuf = readFileSync(filePath);
  const dbBytes = new Uint8Array(dbBuf.buffer, dbBuf.byteOffset, dbBuf.byteLength);
  const walPath = `${filePath}-wal`;
  let walBytes = null;
  if (existsSync(walPath)) {
    try {
      const walBuf = readFileSync(walPath);
      walBytes = new Uint8Array(walBuf.buffer, walBuf.byteOffset, walBuf.byteLength);
    } catch {
      walBytes = null;
    }
  }
  return mergeSqliteWalBuffers(dbBytes, walBytes);
}
