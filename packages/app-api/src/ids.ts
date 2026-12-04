/**
 * Ids are lower-case everywhere in Nett, and the database finds places by their lower-case id, so
 * an upper-case UUID (Swift's `uuidString`) would answer "not found". Every JSON body the app API
 * reads is passed through `lowerCaseIds` first (review-20): the schemas built on MCP's `uuid` and
 * the app's own already lower-case, but `set_plan` is validated later by the use-case and nested
 * answers arrive as `unknown`, so this one pass covers every body alike.
 */

import { AppApiError } from './errors.ts';

/** How deep a body may nest. Real bodies nest a few levels; deeper is refused as input (review-21). */
export const MAX_BODY_DEPTH = 32;

/** A UUID in either case. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** Keys that hold ids: `id`, `…Id` and `…Ids` (`categoryId`, `transactionIds`). */
const ID_KEY = /(?:^id|Id|Ids)$/u;

/**
 * A copy of `value` with every UUID under an id key lower-cased, at any depth and in arrays.
 * Free text is never touched: a note or a description that happens to look like a UUID keeps
 * its case, because only id keys are read.
 */
export function lowerCaseIds(value: unknown, underIdKey = false, depth = 0): unknown {
  if (typeof value === 'string') return underIdKey && UUID.test(value) ? value.toLowerCase() : value;
  if (typeof value !== 'object' || value === null) return value;
  // Bounded before recursing, so a body nested thousands deep is a 400, never a stack overflow (500).
  if (depth >= MAX_BODY_DEPTH) throw new AppApiError('invalid_input', 'The body is nested too deeply.');
  if (Array.isArray(value)) return value.map((item: unknown) => lowerCaseIds(item, underIdKey, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, lowerCaseIds(item, ID_KEY.test(key), depth + 1)]),
  );
}
