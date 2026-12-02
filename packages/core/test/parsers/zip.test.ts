import { describe, expect, it } from 'vitest';
import { assert, integer, property, uint8Array } from 'fast-check';
import { checkZip } from '../../src/parsers/shared/zip.ts';
import { writeSampathXlsx } from '../../src/parsers/banks/sampath/fixtures/statement.ts';

function sample(): Uint8Array {
  return writeSampathXlsx({
    accountNumber: '100000000001',
    holderName: 'A SAMPLE HOLDER',
    address: '1 SAMPLE ROAD',
    currency: 'LKR',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    generatedAt: { year: 2026, month: 12, day: 1, hour: 9, minute: 0, second: 0 },
    opening: 10_000,
    rows: [{ txnDate: '2026-11-02', description: 'X', amount: -5000 }],
  }).bytes;
}

function setU32(bytes: Uint8Array, at: number, value: number): Uint8Array {
  const copy = Uint8Array.from(bytes);
  new DataView(copy.buffer).setUint32(at, value, true);
  return copy;
}

const EOCD_SIGNATURE = 101_010_256; // 'PK\5\6'
const U32_MAX = 4_294_967_295;

/** Offset of the end-of-central-directory record. */
function eocdOffset(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = bytes.length - 22; i >= 0; i -= 1) if (view.getUint32(i, true) === EOCD_SIGNATURE) return i;
  throw new Error('no EOCD');
}

describe('checkZip', () => {
  it('accepts a well-formed XLSX', () => {
    expect(checkZip(sample())).toStrictEqual({ ok: true });
  });

  it('rejects every truncation of a well-formed XLSX', () => {
    const bytes = sample();
    for (let length = 0; length < bytes.length; length += 1) {
      expect(checkZip(bytes.slice(0, length)).ok).toBe(false);
    }
  });

  it('rejects a central directory that points outside the file', () => {
    const bytes = sample();
    const eocd = eocdOffset(bytes);
    expect(checkZip(setU32(bytes, eocd + 16, bytes.length + 10))).toMatchObject({ ok: false });
    expect(checkZip(setU32(bytes, eocd + 12, bytes.length))).toMatchObject({ ok: false });
  });

  it('rejects entries whose declared uncompressed size is a zip bomb', () => {
    const bytes = sample();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const cd = view.getUint32(eocdOffset(bytes) + 16, true);
    expect(checkZip(setU32(bytes, cd + 24, U32_MAX - 255))).toMatchObject({ ok: false });
  });

  it('rejects ZIP64 markers', () => {
    const bytes = sample();
    expect(checkZip(setU32(bytes, eocdOffset(bytes) + 16, U32_MAX))).toMatchObject({ ok: false });
  });

  it('never throws on random bytes, with or without a ZIP signature', () => {
    assert(
      property(uint8Array({ maxLength: 400 }), (tail) => {
        expect(checkZip(tail).ok).toBeTypeOf('boolean');
        expect(checkZip(new Uint8Array([80, 75, 3, 4, ...tail])).ok).toBeTypeOf('boolean');
      }),
    );
  });

  it('never throws on corrupted XLSX files', () => {
    const bytes = sample();
    assert(
      property(integer({ min: 0, max: bytes.length - 1 }), integer({ min: 0, max: 255 }), (at, value) => {
        const broken = Uint8Array.from(bytes);
        broken[at] = value;
        expect(checkZip(broken).ok).toBeTypeOf('boolean');
      }),
    );
  });
});
