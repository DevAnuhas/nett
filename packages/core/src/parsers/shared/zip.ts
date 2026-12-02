/**
 * Structural ZIP check run BEFORE a container is handed to SheetJS.
 *
 * Why: SheetJS 0.20.3 loops forever on some truncated ZIPs (e.g. the first 10 bytes of any XLSX)
 * and on corrupt DEFLATE data (its pure-JS inflater never terminates), which would let a tiny
 * upload hang a server function. This check never throws and only lets through a single-disk,
 * non-ZIP64, unencrypted archive where:
 * - the end-of-central-directory record is the one SheetJS will find (last signature in the file),
 * - the central directory and every local entry lie inside the file,
 * - every entry, read the way SheetJS reads it (local header, stream to end of file), is stored
 *   or a valid DEFLATE stream that inflates to exactly its declared size (validated by
 *   ./inflate.ts, which always terminates),
 * - the total declared size stays under a limit (zip-bomb guard).
 * Magic numbers are written in decimal on purpose (the formatter and the linter disagree on hex
 * digit case).
 */
import { inflatedSize } from './inflate.ts';

const EOCD_SIGNATURE = 101_010_256; // 0x06054b50 'PK\5\6'
const CENTRAL_SIGNATURE = 33_639_248; // 0x02014b50 'PK\1\2'
const LOCAL_SIGNATURE = 67_324_752; // 0x04034b50 'PK\3\4'
const EOCD_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 65_535;
const U16_MAX = 65_535; // ZIP64 marker in 16-bit fields
const U32_MAX = 4_294_967_295; // ZIP64 marker in 32-bit fields
const MAX_ENTRIES = 1000;
/** Bank statements are small; anything that inflates beyond this is refused. */
export const MAX_UNCOMPRESSED_BYTES = 16 * 1024 * 1024;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

export type ZipCheck = { ok: true } | { ok: false; reason: string };

function bad(reason: string): ZipCheck {
  return { ok: false, reason };
}

/**
 * The end-of-central-directory record: the LAST signature in the file (that is the one SheetJS
 * uses), and its comment must end exactly at the end of the file.
 */
function findEocd(view: DataView): number {
  const last = view.byteLength - 4;
  const first = Math.max(0, view.byteLength - EOCD_SIZE - MAX_COMMENT);
  for (let i = last; i >= first; i -= 1) {
    if (view.getUint32(i, true) !== EOCD_SIGNATURE) continue;
    const fits =
      i + EOCD_SIZE <= view.byteLength && i + EOCD_SIZE + view.getUint16(i + 20, true) === view.byteLength;
    return fits ? i : -1;
  }
  return -1;
}

/** SheetJS refuses entries with any of these local flags (encrypted / strong encryption / masked header). */
function encrypted(flags: number): boolean {
  return flags % 2 === 1 || Math.floor(flags / 64) % 2 === 1 || Math.floor(flags / 8192) % 2 === 1;
}

interface Entry {
  method: number;
  compressed: number;
  uncompressed: number;
  local: number;
}

/** The entry's data as SheetJS reads it: from the local header, stream running to end of file. */
function checkEntryData(view: DataView, bytes: Uint8Array, e: Entry): ZipCheck {
  const localFlags = view.getUint16(e.local + 6, true);
  const localMethod = view.getUint16(e.local + 8, true);
  if (encrypted(localFlags)) return bad('encrypted entry');
  if (localMethod !== e.method) return bad('local and central compression differ');
  const dataStart =
    e.local + LOCAL_SIZE + view.getUint16(e.local + 26, true) + view.getUint16(e.local + 28, true);
  if (dataStart > bytes.length) return bad('entry data outside the file');
  if (e.method === METHOD_STORED) {
    return e.compressed === e.uncompressed ? { ok: true } : bad('stored size mismatch');
  }
  const inflated = inflatedSize(bytes.subarray(dataStart), e.uncompressed);
  if (inflated === null) return bad('corrupt compressed data');
  if (inflated.size !== e.uncompressed || inflated.consumed > e.compressed) return bad('entry size mismatch');
  return { ok: true };
}

interface Directory {
  entries: number;
  start: number;
  end: number;
}

function readDirectory(view: DataView, eocd: number): Directory | ZipCheck {
  if (view.getUint16(eocd + 4, true) !== 0 || view.getUint16(eocd + 6, true) !== 0) {
    return bad('multi-disk archive');
  }
  const entriesHere = view.getUint16(eocd + 8, true);
  const entries = view.getUint16(eocd + 10, true);
  const size = view.getUint32(eocd + 12, true);
  const start = view.getUint32(eocd + 16, true);
  if (entries === U16_MAX || size === U32_MAX || start === U32_MAX) {
    return bad('ZIP64 archives are not supported');
  }
  if (entries === 0 || entries !== entriesHere || entries > MAX_ENTRIES) {
    return bad('implausible entry count');
  }
  if (start + size > eocd) return bad('central directory outside the file');
  return { entries, start, end: start + size };
}

function checkEntries(view: DataView, bytes: Uint8Array, dir: Directory): ZipCheck {
  let p = dir.start;
  let inflated = 0;
  for (let n = 0; n < dir.entries; n += 1) {
    if (p + CENTRAL_SIZE > dir.end || view.getUint32(p, true) !== CENTRAL_SIGNATURE) {
      return bad('broken central directory');
    }
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compressed = view.getUint32(p + 20, true);
    const uncompressed = view.getUint32(p + 24, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    if (flags % 2 === 1) return bad('encrypted entry');
    if (method !== METHOD_STORED && method !== METHOD_DEFLATE) return bad('unsupported compression');
    inflated += uncompressed;
    if (inflated > MAX_UNCOMPRESSED_BYTES) return bad('archive inflates beyond the size limit');
    if (local + LOCAL_SIZE > dir.start || view.getUint32(local, true) !== LOCAL_SIGNATURE) {
      return bad('broken local header');
    }
    const dataStart =
      local + LOCAL_SIZE + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (dataStart + compressed > dir.start) return bad('entry data outside the file');
    const data = checkEntryData(view, bytes, { method, compressed, uncompressed, local });
    if (!data.ok) return data;
    p += CENTRAL_SIZE + nameLength + extraLength + commentLength;
  }
  return p <= dir.end ? { ok: true } : bad('central directory overruns its size');
}

/** Validates the container structure of a ZIP (XLSX/ODS). Never throws. */
export function checkZip(bytes: Uint8Array): ZipCheck {
  try {
    if (bytes.length < EOCD_SIZE + LOCAL_SIZE) return bad('too short to be a ZIP');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const eocd = findEocd(view);
    if (eocd === -1) return bad('no end-of-central-directory record (truncated?)');
    const dir = readDirectory(view, eocd);
    return 'ok' in dir ? dir : checkEntries(view, bytes, dir);
  } catch {
    // DataView reads past the end throw RangeError; any of them means a malformed archive.
    return bad('malformed ZIP structure');
  }
}
