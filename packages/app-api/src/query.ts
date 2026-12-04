/**
 * Query strings to plain objects, so GET inputs are validated by the same zod schemas as bodies.
 *
 * - Lists are comma separated (`state=estimated,confirmed`); a repeated list key adds to it.
 * - Whole numbers are digits only (`limit=50`), booleans `true` / `false`.
 * - An empty value is the same as leaving the key out.
 * - An unknown key, or a repeated single-value key, is invalid_input (a client bug, said early).
 */
import { AppApiError } from './errors.ts';
import { QUERY_LIMITS } from './limits.ts';

export type ParamKind = 'string' | 'int' | 'bool' | 'list';
export type QuerySpec = Readonly<Record<string, ParamKind>>;

const INT = /^-?\d{1,15}$/u;

function invalid(message: string): AppApiError {
  return new AppApiError('invalid_input', message);
}

function scalar(key: string, kind: Exclude<ParamKind, 'list'>, value: string): string | number | boolean {
  if (kind === 'int') {
    if (!INT.test(value)) throw invalid(`${key} must be a whole number`);
    return Number(value);
  }
  if (kind === 'bool') {
    if (value !== 'true' && value !== 'false') throw invalid(`${key} must be true or false`);
    return value === 'true';
  }
  return value;
}

function listOf(values: readonly string[]): string[] {
  return values
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter((v) => v !== '');
}

/** The query as an object of the kinds in `spec`. */
export function queryObject(params: URLSearchParams, spec: QuerySpec): Record<string, unknown> {
  if (params.toString().length > QUERY_LIMITS.maxQueryChars) throw invalid('the query string is too long');
  const out: Record<string, unknown> = {};
  for (const key of new Set(params.keys())) {
    const kind = Object.hasOwn(spec, key) ? spec[key] : undefined;
    if (kind === undefined) throw invalid(`unknown query parameter "${key.slice(0, 40)}"`);
    const values = params.getAll(key);
    if (kind === 'list') {
      const list = listOf(values);
      if (list.length > 0) out[key] = list;
      continue;
    }
    const present = values.filter((v) => v !== '');
    if (present.length > 1) throw invalid(`${key} is given more than once`);
    const [value] = present;
    if (value !== undefined) out[key] = scalar(key, kind, value);
  }
  return out;
}
