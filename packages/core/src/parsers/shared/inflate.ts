/**
 * Raw DEFLATE (RFC 1951) stream validator, after Mark Adler's puff.c.
 *
 * It decodes the stream without keeping the output (back-references only need the output
 * length) and returns how many bytes the stream inflates to, or null if the stream is invalid,
 * truncated or inflates beyond `maxOutput`. It always terminates: every step consumes input bits
 * or ends, and output is bounded. Used to vet XLSX entries before SheetJS's own inflater sees
 * them (it loops forever on some corrupt streams). Written with arithmetic instead of bit
 * operators to satisfy the lint rules; files here are small, so speed is not a concern.
 */

const MAX_BITS = 15;
const MAX_LIT_LEN_CODES = 286;
const MAX_DIST_CODES = 30;
const FIXED_LIT_LEN_CODES = 288;
const END_OF_BLOCK = 256;
const STORED_LENGTH_MAX = 65_535;
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195,
  227, 258,
];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097,
  6145, 8193, 12_289, 16_385, 24_577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

class InvalidStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidStreamError';
  }
}

interface Huffman {
  count: number[]; // codes per length, index 0..MAX_BITS
  symbol: number[]; // symbols ordered by code
  /** > 0 when the code is incomplete (unused code space). */
  left: number;
}

function huffman(lengths: readonly number[]): Huffman {
  const count = Array.from({ length: MAX_BITS + 1 }, () => 0);
  for (const len of lengths) count[len] = (count[len] ?? 0) + 1;
  let left = 1;
  for (let len = 1; len <= MAX_BITS; len += 1) {
    left = left * 2 - (count[len] ?? 0);
    if (left < 0) throw new InvalidStreamError('over-subscribed code');
  }
  const offsets = [0, 0];
  for (let len = 1; len < MAX_BITS; len += 1) offsets[len + 1] = (offsets[len] ?? 0) + (count[len] ?? 0);
  const symbol: number[] = [];
  for (const [sym, len] of lengths.entries()) {
    if (len === 0) continue;
    const at = offsets[len] ?? 0;
    symbol[at] = sym;
    offsets[len] = at + 1;
  }
  return { count, symbol, left: count[0] === lengths.length ? 0 : left };
}

/** Bit reader over the input plus the running output length. */
interface Reader {
  readonly input: Uint8Array;
  readonly maxOutput: number;
  pos: number;
  buffer: number;
  held: number;
  produced: number;
}

/** Next `need` bits, least significant first. */
function bits(r: Reader, need: number): number {
  let value = r.buffer;
  while (r.held < need) {
    const next = r.input[r.pos];
    if (next === undefined) throw new InvalidStreamError('unexpected end of stream');
    value += next * 2 ** r.held;
    r.pos += 1;
    r.held += 8;
  }
  const scale = 2 ** need;
  r.buffer = Math.floor(value / scale);
  r.held -= need;
  return value % scale;
}

function alignToByte(r: Reader): void {
  r.buffer = 0;
  r.held = 0;
}

function byte(r: Reader): number {
  const value = r.input[r.pos];
  if (value === undefined) throw new InvalidStreamError('unexpected end of stream');
  r.pos += 1;
  return value;
}

function emit(r: Reader, count: number): void {
  r.produced += count;
  if (r.produced > r.maxOutput) throw new InvalidStreamError('inflates beyond the limit');
}

/** Canonical Huffman decode, one bit at a time (puff.c). */
function decode(r: Reader, h: Huffman): number {
  let code = 0;
  let first = 0;
  let index = 0;
  for (let len = 1; len <= MAX_BITS; len += 1) {
    code += bits(r, 1);
    const count = h.count[len] ?? 0;
    if (code - count < first) {
      const sym = h.symbol[index + (code - first)];
      if (sym === undefined) throw new InvalidStreamError('bad code');
      return sym;
    }
    index += count;
    first = (first + count) * 2;
    code *= 2;
  }
  throw new InvalidStreamError('ran out of codes');
}

function stored(r: Reader): void {
  alignToByte(r);
  const len = byte(r) + byte(r) * 256;
  const complement = byte(r) + byte(r) * 256;
  if (len !== STORED_LENGTH_MAX - complement) throw new InvalidStreamError('stored length mismatch');
  for (let i = 0; i < len; i += 1) byte(r);
  emit(r, len);
}

function codes(r: Reader, lit: Huffman, dist: Huffman): void {
  for (;;) {
    const sym = decode(r, lit);
    if (sym < END_OF_BLOCK) {
      emit(r, 1);
      continue;
    }
    if (sym === END_OF_BLOCK) return;
    const li = sym - 257;
    const base = LENGTH_BASE[li];
    const extra = LENGTH_EXTRA[li];
    if (base === undefined || extra === undefined) throw new InvalidStreamError('bad length symbol');
    const length = base + bits(r, extra);
    const di = decode(r, dist);
    const dBase = DIST_BASE[di];
    const dExtra = DIST_EXTRA[di];
    if (dBase === undefined || dExtra === undefined) throw new InvalidStreamError('bad distance symbol');
    const distance = dBase + bits(r, dExtra);
    if (distance > r.produced) throw new InvalidStreamError('distance too far back');
    emit(r, length);
  }
}

const FIXED = ((): { lit: Huffman; dist: Huffman } => {
  const lengths = Array.from({ length: FIXED_LIT_LEN_CODES }, (_, i) => {
    if (i < 144) return 8;
    if (i < 256) return 9;
    return i < 280 ? 7 : 8;
  });
  return { lit: huffman(lengths), dist: huffman(Array.from({ length: MAX_DIST_CODES }, () => 5)) };
})();

/** Code-length repeat symbols 16 (previous length), 17 and 18 (zeros). */
function repeatOf(r: Reader, sym: number, previous: number | undefined): { value: number; repeat: number } {
  if (sym === 16) {
    if (previous === undefined) throw new InvalidStreamError('repeat with no previous length');
    return { value: previous, repeat: 3 + bits(r, 2) };
  }
  return sym === 17 ? { value: 0, repeat: 3 + bits(r, 3) } : { value: 0, repeat: 11 + bits(r, 7) };
}

function codeLengths(r: Reader, total: number, lenCode: Huffman): number[] {
  const lengths: number[] = [];
  while (lengths.length < total) {
    const sym = decode(r, lenCode);
    if (sym < 16) {
      lengths.push(sym);
      continue;
    }
    const { value, repeat } = repeatOf(r, sym, lengths.at(-1));
    if (lengths.length + repeat > total) throw new InvalidStreamError('too many lengths');
    for (let i = 0; i < repeat; i += 1) lengths.push(value);
  }
  return lengths;
}

function dynamic(r: Reader): void {
  const nLit = bits(r, 5) + 257;
  const nDist = bits(r, 5) + 1;
  const nCode = bits(r, 4) + 4;
  if (nLit > MAX_LIT_LEN_CODES || nDist > MAX_DIST_CODES) throw new InvalidStreamError('bad counts');
  const clLengths = Array.from({ length: 19 }, () => 0);
  for (let i = 0; i < nCode; i += 1) clLengths[CODE_LENGTH_ORDER[i] ?? 0] = bits(r, 3);
  const lenCode = huffman(clLengths);
  if (lenCode.left !== 0) throw new InvalidStreamError('incomplete code-length code');
  const lengths = codeLengths(r, nLit + nDist, lenCode);
  if (lengths[END_OF_BLOCK] === 0) throw new InvalidStreamError('no end-of-block code');
  const lit = huffman(lengths.slice(0, nLit));
  if (lit.left !== 0 && nLit !== (lit.count[0] ?? 0) + (lit.count[1] ?? 0)) {
    throw new InvalidStreamError('incomplete literal code');
  }
  const dist = huffman(lengths.slice(nLit));
  if (dist.left !== 0 && nDist !== (dist.count[0] ?? 0) + (dist.count[1] ?? 0)) {
    throw new InvalidStreamError('incomplete distance code');
  }
  codes(r, lit, dist);
}

/** Inflated size of the raw DEFLATE stream at the start of `input`, or null when invalid. */
export function inflatedSize(
  input: Uint8Array,
  maxOutput: number,
): { size: number; consumed: number } | null {
  const r: Reader = { input, maxOutput, pos: 0, buffer: 0, held: 0, produced: 0 };
  try {
    let last = 0;
    while (last === 0) {
      last = bits(r, 1);
      const type = bits(r, 2);
      if (type === 0) stored(r);
      else if (type === 1) codes(r, FIXED.lit, FIXED.dist);
      else if (type === 2) dynamic(r);
      else throw new InvalidStreamError('reserved block type');
    }
    return { size: r.produced, consumed: r.pos };
  } catch (error) {
    if (error instanceof InvalidStreamError) return null;
    throw error;
  }
}
