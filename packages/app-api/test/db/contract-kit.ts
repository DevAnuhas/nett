/**
 * Contract fixtures (docs/ios/ARCHITECTURE.md §4.4): placeholders in, placeholders out, and the
 * shape comparison the replay uses. Pure functions; the DB test drives them.
 *
 * Shape rules (what drift means):
 * - objects: the same keys, recursively, each with the same JSON type;
 * - a Money ({ minor, currency, formatted }) is its own type: a Money must stay a Money;
 * - null matches any type (whether a value is there is data, not contract);
 * - arrays: the elements of each side are merged into one shape (keys of all elements, order
 *   independent), then compared; an empty array matches any array.
 */

export type Shape =
  | { kind: 'null' | 'string' | 'number' | 'boolean' | 'money' }
  | { kind: 'array'; of: Shape | null }
  | { kind: 'object'; keys: Map<string, Shape> };

const PLACEHOLDER = /<(?<name>[a-z0-9-]+(?::[a-z0-9-]+)?)>/gu;
const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;
export const FIXED_INSTANT = '2026-12-01T04:30:00.000Z';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every `<name>` in strings of `value` replaced by refs[name]; a missing ref is an error. */
export function resolve<T>(value: T, refs: Readonly<Record<string, string>>): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      return v.replaceAll(PLACEHOLDER, (_m, name: string) => {
        const found = refs[name];
        if (found === undefined) throw new Error(`fixture placeholder <${name}> has no value`);
        return found;
      });
    }
    if (Array.isArray(v)) return v.map((item) => walk(item));
    if (isRecord(v)) return Object.fromEntries(Object.entries(v).map(([k, child]) => [k, walk(child)]));
    return v;
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- resolve keeps the JSON structure of T
  return walk(value) as T;
}

/** Secrets and per-run values that are not ids: replaced by stable stand-ins. */
function stableText(text: string): string {
  if (/^nett_dev_[0-9A-Za-z]+$/u.test(text)) return 'nett_dev_<token>';
  if (/^nett_pat_[0-9A-Za-z]+$/u.test(text)) return 'nett_pat_<token>';
  if (text.startsWith('memory://')) return 'https://storage.example.test/<signed-url>';
  if (text.endsWith('@nett.test')) return 'sample@nett.test';
  if (INSTANT.test(text)) return FIXED_INSTANT;
  return text;
}

/** Refs named `cursor:*` are opaque paging cursors (base64 of a date, an instant and an id). */
const CURSOR_REF = 'cursor:';

/**
 * A response body with every id as a placeholder: known refs by name (`<account:combank>`), any
 * other UUID as `<id:N>` in order of first appearance; a known paging cursor, where it is the whole
 * string, by name (`<cursor:transactions>`, so the next page's request can name it); secrets,
 * signed URLs, the test email and instants replaced by stable values. Dates (YYYY-MM-DD) and
 * amounts are kept.
 */
export function normalize(body: unknown, refs: Readonly<Record<string, string>>): unknown {
  const cursors = new Map(
    Object.entries(refs)
      .filter(([name]) => name.startsWith(CURSOR_REF))
      .map(([name, value]) => [value, `<${name}>`]),
  );
  const byValue = new Map<string, string>();
  for (const [name, value] of Object.entries(refs)) {
    if (UUID_IN_TEXT.test(value)) byValue.set(value.toLowerCase(), `<${name}>`);
    UUID_IN_TEXT.lastIndex = 0;
  }
  const anonymous = new Map<string, string>();
  const idFor = (uuid: string): string => {
    const key = uuid.toLowerCase();
    const known = byValue.get(key) ?? anonymous.get(key);
    if (known !== undefined) return known;
    const next = `<id:${anonymous.size + 1}>`;
    anonymous.set(key, next);
    return next;
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      return cursors.get(v) ?? stableText(v).replaceAll(UUID_IN_TEXT, (m) => idFor(m));
    }
    if (Array.isArray(v)) return v.map((item) => walk(item));
    if (isRecord(v)) return Object.fromEntries(Object.entries(v).map(([k, child]) => [k, walk(child)]));
    return v;
  };
  return walk(body);
}

function isMoney(value: Record<string, unknown>): boolean {
  const keys = Object.keys(value).toSorted();
  return (
    keys.join(',') === 'currency,formatted,minor' &&
    typeof value.minor === 'number' &&
    typeof value.currency === 'string' &&
    typeof value.formatted === 'string'
  );
}

/** Two shapes as one (array elements): keys of both, null giving way to any type. */
export function mergeShapes(a: Shape, b: Shape): Shape {
  if (a.kind === 'null') return b;
  if (b.kind === 'null') return a;
  if (a.kind === 'object' && b.kind === 'object') {
    const keys = new Map(a.keys);
    for (const [key, shape] of b.keys) {
      const mine = keys.get(key);
      keys.set(key, mine === undefined ? shape : mergeShapes(mine, shape));
    }
    return { kind: 'object', keys };
  }
  if (a.kind === 'array' && b.kind === 'array') {
    if (a.of === null) return b;
    if (b.of === null) return a;
    return { kind: 'array', of: mergeShapes(a.of, b.of) };
  }
  // Different kinds stay as the first; the comparison reports it.
  return a;
}

export function shapeOf(value: unknown): Shape {
  if (value === null || value === undefined) return { kind: 'null' };
  if (typeof value === 'string') return { kind: 'string' };
  if (typeof value === 'number') return { kind: 'number' };
  if (typeof value === 'boolean') return { kind: 'boolean' };
  if (Array.isArray(value)) {
    let merged: Shape | null = null;
    for (const item of value) {
      const shape = shapeOf(item);
      merged = merged === null ? shape : mergeShapes(merged, shape);
    }
    return { kind: 'array', of: merged };
  }
  if (isRecord(value)) {
    if (isMoney(value)) return { kind: 'money' };
    return { kind: 'object', keys: new Map(Object.entries(value).map(([k, v]) => [k, shapeOf(v)])) };
  }
  return { kind: 'null' };
}

/** Where `actual` differs from `expected`, as readable paths (empty: the same shape). */
export function shapeDiff(expected: Shape, actual: Shape, path = 'body'): string[] {
  if (expected.kind === 'null' || actual.kind === 'null') return [];
  if (expected.kind !== actual.kind) return [`${path}: expected ${expected.kind}, got ${actual.kind}`];
  if (expected.kind === 'array' && actual.kind === 'array') {
    if (expected.of === null || actual.of === null) return [];
    return shapeDiff(expected.of, actual.of, `${path}[]`);
  }
  if (expected.kind === 'object' && actual.kind === 'object') {
    const problems: string[] = [];
    for (const key of expected.keys.keys()) {
      if (!actual.keys.has(key)) problems.push(`${path}.${key}: missing`);
    }
    for (const [key, shape] of actual.keys) {
      const want = expected.keys.get(key);
      if (want === undefined) problems.push(`${path}.${key}: not in the fixture`);
      else problems.push(...shapeDiff(want, shape, `${path}.${key}`));
    }
    return problems;
  }
  return [];
}

export interface Fixture {
  request: { method: string; path: string; query: Record<string, string>; body: unknown };
  response: { status: number; headers?: Record<string, string>; body: unknown };
}
