import { describe, expect, it } from 'vitest';
import { findGreyHeadings } from './grey-headings';

function linesIn(source: string): number[] {
  return findGreyHeadings(source).map((h) => h.line);
}

describe('findGreyHeadings', () => {
  it('finds a grey heading, table heading, legend or menu label', () => {
    const source = [
      '<h2 className="text-sm font-medium text-muted-foreground">Today</h2>',
      '<h3 id="x" className="text-subtle">Rule</h3>',
      '<th scope="col" className="pb-1 text-xs text-subtle">Mo</th>',
      '<legend className="text-muted-foreground">Who paid</legend>',
      '<DropdownMenuLabel className="text-sm text-subtle">Appearance</DropdownMenuLabel>',
    ].join('\n');
    expect(linesIn(source)).toStrictEqual([1, 2, 3, 4, 5]);
  });

  it('finds one whose attributes the formatter wrapped onto the next lines', () => {
    const source = ['<h2', '  id="day"', '  className="px-1 text-sm text-muted-foreground"', '>'].join('\n');
    expect(linesIn(source)).toStrictEqual([1]);
  });

  it('leaves ink headings, grey text that is not a heading, and comments alone', () => {
    const source = [
      '<h2 className="text-lg font-semibold text-foreground">Accounts</h2>',
      '<p className="text-sm text-muted-foreground">A hint</p>',
      '<span className="text-subtle">since 3 Nov</span>',
      '// <h3 className="text-subtle">old</h3>',
    ].join('\n');
    expect(linesIn(source)).toStrictEqual([]);
  });
});

/** Every TSX/JSX source file in the web app (tests excluded). */
const SOURCES: Record<string, string> = import.meta.glob(
  ['/apps/web/src/**/*.{tsx,jsx}', '!**/*.test.{tsx,jsx}'],
  { query: '?raw', import: 'default', eager: true },
);

/** Files another open change owns, each with why; they take the same rule there. */
const OWNED_ELSEWHERE: ReadonlySet<string> = new Set([
  // The Safe to spend hero's label: the Safe to spend change owns the file and applies this rule.
  '/apps/web/src/components/home/safe-to-spend-hero.tsx',
]);

describe('the web app has no grey headings (the owner’s look rule)', () => {
  it('scans a real number of files', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
  });

  it('finds none in apps/web/src', () => {
    const found = Object.entries(SOURCES)
      .filter(([path]) => !OWNED_ELSEWHERE.has(path))
      .flatMap(([path, source]) => findGreyHeadings(source).map((h) => `${path}:${h.line} <${h.element}>`));
    expect(found).toStrictEqual([]);
  });
});
