/** '35.4554' at scale 6 -> 35455400. Exact integer scaling for prices and quantities. Pure. */
export function parseScaled(text: string, scale: number): number | null {
  const match = /^(?<whole>\d{1,12})(?:\.(?<frac>\d+))?$/u.exec(text.trim().replaceAll(',', ''));
  if (match?.groups === undefined) return null;
  const frac = match.groups.frac ?? '';
  if (frac.length > scale) return null;
  const value =
    BigInt(match.groups.whole ?? '0') * 10n ** BigInt(scale) + BigInt(frac.padEnd(scale, '0') || '0');
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}
