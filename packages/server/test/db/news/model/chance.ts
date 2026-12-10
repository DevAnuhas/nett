// oxlint-disable no-bitwise -- mulberry32 is 32-bit integer arithmetic
/** A seeded PRNG (mulberry32): numbers in [0, 1), the same sequence for the same seed. */
export function chanceOf(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    // mulberry32's increment, 0x6D2B79F5 (in decimal: the formatter and the linter disagree on hex case).
    a = (a + 1_831_565_813) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
