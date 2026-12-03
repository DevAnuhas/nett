import { describe, expect, it } from 'vitest';
import { INSTITUTIONS } from '@nett/core/institutions.ts';
import { svgProblems } from './svg-safety';

/** Every committed SVG logo, as text (Vite glob, keyed by repo path). */
const SVGS: Record<string, unknown> = import.meta.glob('/apps/web/public/institutions/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
});
/** Every committed logo file, by repo path (not loaded). */
const FILES: Record<string, unknown> = import.meta.glob('/apps/web/public/institutions/*');

function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** The logo files the registry names (institutions without one show a monogram). */
function namedLogos(): string[] {
  return INSTITUTIONS.flatMap((i) => (i.logo === null ? [] : [i.logo])).toSorted();
}

/** "file: problem; problem" for each committed SVG svgProblems refuses. */
function refusedSvgs(): string[] {
  return Object.entries(SVGS).flatMap(([path, text]) => {
    const problems = typeof text === 'string' ? svgProblems(text) : ['not text'];
    return problems.length === 0 ? [] : [`${fileName(path)}: ${problems.join('; ')}`];
  });
}

describe('institution logos in apps/web/public/institutions', () => {
  it('has a file for every logo the registry names, and no file it does not name', () => {
    const files = Object.keys(FILES).map((p) => fileName(p));
    expect(files.toSorted()).toStrictEqual(namedLogos());
  });

  it('ships only SVGs that cannot run, load or embed anything, and that scale', () => {
    expect(Object.keys(SVGS).length).toBeGreaterThan(0);
    expect(refusedSvgs()).toStrictEqual([]);
  });
});
