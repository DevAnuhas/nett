import { describe, expect, it } from 'vitest';
import { findGreyHeadings } from './grey-headings';
import type { GreyHeading } from './grey-headings';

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

  it('finds a grey class anywhere in the opening tag: cn(), a ternary, a template, after an arrow', () => {
    const source = [
      "<h2 className={cn('text-sm font-medium', 'text-muted-foreground')}>Today</h2>",
      "<h3 className={quiet ? 'text-subtle' : 'text-foreground'}>Rule</h3>",
      '<CardTitle onClick={() => open(1)} className="text-muted-foreground">Plan</CardTitle>',
      "<SheetTitle className={cn(count > 1 && 'text-subtle')}>Add</SheetTitle>",
      '<h4 title="a > b" className="text-subtle">Odd</h4>',
      '<CardTitle icon={<Icon className="size-4" />} className="text-subtle">Plan</CardTitle>',
      `<h2 className={\`px-1 \${quiet ? 'text-subtle' : ''}\`}>Today</h2>`,
    ].join('\n');
    expect(linesIn(source)).toStrictEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('finds letter-spaced capitals (uppercase, wide tracking) and every title component', () => {
    const source = [
      '<h2 className="text-xs uppercase">Accounts</h2>',
      '<DialogTitle className="tracking-wide">Add</DialogTitle>',
      '<DrawerTitle className="tracking-wider">Add</DrawerTitle>',
      '<AlertDialogTitle className="tracking-widest">Void?</AlertDialogTitle>',
      '<FieldLegend className="uppercase">Who paid</FieldLegend>',
      '<FieldTitle className="text-subtle">Scope</FieldTitle>',
    ].join('\n');
    expect(findGreyHeadings(source)).toStrictEqual([
      { line: 1, element: 'h2', look: 'uppercase' },
      { line: 2, element: 'DialogTitle', look: 'tracking-wide' },
      { line: 3, element: 'DrawerTitle', look: 'tracking-wider' },
      { line: 4, element: 'AlertDialogTitle', look: 'tracking-widest' },
      { line: 5, element: 'FieldLegend', look: 'uppercase' },
      { line: 6, element: 'FieldTitle', look: 'text-subtle' },
    ]);
  });

  it('finds the empty-state, alert, popover and list item titles too', () => {
    const source = [
      '<EmptyTitle className="text-muted-foreground">Nothing yet</EmptyTitle>',
      '<AlertTitle className="uppercase">Held</AlertTitle>',
      '<PopoverTitle className="text-subtle">Filter</PopoverTitle>',
      '<ItemTitle className="tracking-wider">Cash</ItemTitle>',
    ].join('\n');
    expect(findGreyHeadings(source)).toStrictEqual([
      { line: 1, element: 'EmptyTitle', look: 'text-muted-foreground' },
      { line: 2, element: 'AlertTitle', look: 'uppercase' },
      { line: 3, element: 'PopoverTitle', look: 'text-subtle' },
      { line: 4, element: 'ItemTitle', look: 'tracking-wider' },
    ]);
  });

  it('finds capitalised words and wide arbitrary tracking', () => {
    const source = [
      '<h2 className="capitalize">monday 30 nov</h2>',
      '<CardTitle className="md:capitalize">plan</CardTitle>',
      '<h3 className="tracking-[0.2em]">Rule</h3>',
      '<th className="tracking-[2px]">Mo</th>',
      '<SheetTitle className="tracking-[.1em]">Add</SheetTitle>',
    ].join('\n');
    expect(findGreyHeadings(source)).toStrictEqual([
      { line: 1, element: 'h2', look: 'capitalize' },
      { line: 2, element: 'CardTitle', look: 'capitalize' },
      { line: 3, element: 'h3', look: 'tracking-[0.2em]' },
      { line: 4, element: 'th', look: 'tracking-[2px]' },
      { line: 5, element: 'SheetTitle', look: 'tracking-[.1em]' },
    ]);
  });

  it('leaves tight or zero arbitrary tracking alone, as it does tracking-tight', () => {
    const source = [
      '<h1 className="text-3xl tracking-[-0.04em]">Nett</h1>',
      '<h2 className="tracking-[0em]">Today</h2>',
      '<DialogTitle className="tracking-[0]">Add</DialogTitle>',
    ].join('\n');
    expect(linesIn(source)).toStrictEqual([]);
  });

  it('reads only the opening tag: grey text inside or after a heading is not the heading', () => {
    const source = [
      '<h2 className="font-semibold text-foreground"><span className="text-subtle">since 3 Nov</span></h2>',
      '<h3 className="font-semibold">Rule</h3><p className="text-muted-foreground">A hint</p>',
      '<thead className="text-subtle">',
      '<h1 className="text-3xl tracking-tight">Nett</h1>',
      '<CardTitle>Plan</CardTitle>',
    ].join('\n');
    expect(linesIn(source)).toStrictEqual([]);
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

/** What the guard finds in one scanned file; none for a file that is gone. */
function greyHeadingsIn(path: string): GreyHeading[] {
  return findGreyHeadings(SOURCES[path] ?? '');
}

describe('the web app has no grey headings (the owner’s look rule)', () => {
  it('scans a real number of files', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
  });

  it('still finds a grey heading in each file owned elsewhere: delete its entry once that change fixes it', () => {
    const fixed = [...OWNED_ELSEWHERE].filter((path) => greyHeadingsIn(path).length === 0);
    expect(fixed).toStrictEqual([]);
  });

  it('finds none in apps/web/src', () => {
    const found = Object.entries(SOURCES)
      .filter(([path]) => !OWNED_ELSEWHERE.has(path))
      .flatMap(([path, source]) =>
        findGreyHeadings(source).map((h) => `${path}:${h.line} <${h.element}> ${h.look}`),
      );
    expect(found).toStrictEqual([]);
  });
});
