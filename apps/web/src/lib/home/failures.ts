/**
 * Home's sections load and fail on their own. One failing section says so in place; when two or
 * more fail (the database is down, say) a stack of identical error boxes is loud, not calm, so
 * they collapse into one notice at the top (UX review S9). Pure.
 */
import type { Loaded } from '@/lib/data/load';
import type { UiError } from '@/lib/ui-error';

export interface HomeFailure {
  collapse: boolean;
  notice: UiError | null;
}

export function homeFailures(results: readonly Loaded<unknown>[]): HomeFailure {
  const errors = results.flatMap((r) => (r.ok ? [] : [r.error]));
  const [first] = errors;
  if (errors.length < 2 || first === undefined) return { collapse: false, notice: null };
  const lead = errors.find((e) => e.code !== 'not_implemented') ?? first;
  if (lead.code === 'not_implemented') return { collapse: true, notice: lead };
  return {
    collapse: true,
    notice: {
      ...lead,
      title: errors.length === results.length ? 'Home didn’t load' : 'Parts of Home didn’t load',
      retryable: errors.some((e) => e.retryable),
    },
  };
}
