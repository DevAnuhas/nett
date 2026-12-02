import { describe, expect, it } from 'vitest';
import { assert, asyncProperty, integer, property, string, uint8Array } from 'fast-check';
import { inflatedSize } from '../../src/parsers/shared/inflate.ts';

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([Uint8Array.from(data)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const enc = new TextEncoder();
const LIMIT = 1024 * 1024;

function withinLimit(result: ReturnType<typeof inflatedSize>): boolean {
  return result === null || result.size <= LIMIT;
}

describe('inflatedSize', () => {
  it('measures streams produced by a real deflater (fixed and dynamic blocks)', async () => {
    await assert(
      asyncProperty(string({ maxLength: 3000 }), async (text) => {
        const data = enc.encode(text.repeat(3));
        const compressed = await deflateRaw(data);
        expect(inflatedSize(compressed, LIMIT)).toStrictEqual({
          size: data.length,
          consumed: compressed.length,
        });
      }),
      { numRuns: 60 },
    );
  });

  it('measures incompressible data', async () => {
    await assert(
      asyncProperty(uint8Array({ minLength: 1, maxLength: 5000 }), async (data) => {
        const compressed = await deflateRaw(data);
        expect(inflatedSize(compressed, LIMIT)?.size).toBe(data.length);
      }),
      { numRuns: 40 },
    );
  });

  it('reads a hand-made stored block', () => {
    // BFINAL=1, BTYPE=00, then LEN=3, NLEN=~3, 'abc'
    expect(inflatedSize(new Uint8Array([1, 3, 0, 252, 255, 97, 98, 99]), LIMIT)).toStrictEqual({
      size: 3,
      consumed: 8,
    });
    expect(inflatedSize(new Uint8Array([1, 3, 0, 0, 0, 97, 98, 99]), LIMIT)).toBeNull();
  });

  it('rejects every truncation of a valid stream', async () => {
    const compressed = await deflateRaw(
      enc.encode('Tran Date,Particulars,DR/CR,Amount,Balance\n'.repeat(50)),
    );
    for (let length = 0; length < compressed.length; length += 1) {
      expect(inflatedSize(compressed.slice(0, length), LIMIT)).toBeNull();
    }
  });

  it('stops at the output limit', async () => {
    const compressed = await deflateRaw(new Uint8Array(100_000));
    expect(inflatedSize(compressed, 99_999)).toBeNull();
    expect(inflatedSize(compressed, 100_000)?.size).toBe(100_000);
  });

  it('rejects the reserved block type and empty input', () => {
    expect(inflatedSize(new Uint8Array([7]), LIMIT)).toBeNull();
    expect(inflatedSize(new Uint8Array(0), LIMIT)).toBeNull();
  });

  it('terminates without throwing on corrupted streams', async () => {
    const compressed = await deflateRaw(
      enc.encode('02-11-2026,Fee:Service Charge,D,-50.00, 150.00\n'.repeat(80)),
    );
    assert(
      property(
        integer({ min: 0, max: compressed.length - 1 }),
        integer({ min: 0, max: 255 }),
        integer({ min: 1, max: 32 }),
        (at, value, span) => {
          const broken = Uint8Array.from(compressed);
          broken.fill(value, at, at + span);
          const result = inflatedSize(broken, LIMIT);
          expect(withinLimit(result)).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('terminates without throwing on random bytes', () => {
    assert(
      property(uint8Array({ maxLength: 600 }), (bytes) => {
        const result = inflatedSize(bytes, LIMIT);
        expect(withinLimit(result)).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });
});
