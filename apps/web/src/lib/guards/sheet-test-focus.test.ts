import { describe, expect, it } from 'vitest';
import { findUnsettledSheetTests } from './sheet-test-focus';

/** The shared helpers, imported as a test file does (names count only when imported from there). */
const IMPORTS =
  "import { afterSheetTest, focusReturned, sheetsClosed, stubViewport } from '@/lib/testing/sheet';";

/** A test file's source: the helpers' import, then `lines` (so its line 2 is `lines[0]`). */
function file(...lines: string[]): string {
  return [IMPORTS, ...lines].join('\n');
}

/** The titles of the blocks the guard flags. */
function flagged(source: string): string[] {
  return findUnsettledSheetTests(source).map((block) => block.title);
}

describe('findUnsettledSheetTests: what settles focus', () => {
  it('flags a block that stubs the screen size and ends with a plain cleanup()', () => {
    const source = file(
      "describe('<Thing>', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '    vi.unstubAllGlobals();',
      '  });',
      "  it('opens', () => {",
      '    stubViewport(true);',
      '  });',
      '});',
    );
    expect(findUnsettledSheetTests(source)).toStrictEqual([
      { line: 2, title: '<Thing>', opens: 'stubViewport(' },
    ]);
  });

  it('passes afterSheetTest, and a settle call after the hook’s last cleanup()', () => {
    const source = file(
      "describe('one', () => {",
      '  afterEach(afterSheetTest);',
      "  it('a', () => { stubViewport(true); });",
      '});',
      "describe('two', () => {",
      '  afterEach(async () => {',
      '    cleanup();',
      '    await focusReturned();',
      '  });',
      "  it('b', () => { render(<ConfirmSheet open />); });",
      '});',
      "describe('three', () => {",
      '  afterEach(async () => {',
      '    await sheetsClosed();',
      '    await afterSheetTest();',
      '  });',
      "  it('c', () => { screen.getByRole('alertdialog'); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual([]);
  });

  it('flags a settle call that comes before the hook’s last cleanup()', () => {
    const source = file(
      "describe('settles then unmounts', () => {",
      '  afterEach(async () => {',
      '    await sheetsClosed();',
      '    cleanup();',
      '  });',
      "  it('a', () => { stubViewport(false); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['settles then unmounts']);
  });

  it('flags cleanup() and the settle call in two separate hooks (Vitest runs the last registered first)', () => {
    const source = file(
      "describe('two hooks', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      '  afterEach(async () => {',
      '    await focusReturned();',
      '  });',
      "  it('a', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['two hooks']);
  });

  it('trusts a settle name only when it is imported from lib/testing/sheet, not a local name-alike', () => {
    const source = [
      "import { stubViewport } from '@/lib/testing/sheet';",
      'async function focusReturned(): Promise<void> {',
      '  // nothing: it only shares the name',
      '}',
      "describe('name-alike', () => {",
      '  afterEach(async () => {',
      '    cleanup();',
      '    await focusReturned();',
      '  });',
      "  it('a', () => { stubViewport(true); });",
      '});',
    ].join('\n');
    expect(flagged(source)).toStrictEqual(['name-alike']);
  });

  it('follows the file’s own helpers, functions and arrow functions, and takes one by reference', () => {
    const source = file(
      "import { afterSheetTest as done } from '@/lib/testing/sheet';",
      'async function allSheetsClosed(): Promise<void> {',
      '  await sheetsClosed();',
      '}',
      'const teardown = async (): Promise<void> => {',
      '  cleanup();',
      '  await focusReturned();',
      '};',
      'function unrelated(): void {',
      '  cleanup();',
      '}',
      "describe('own function, after cleanup', () => {",
      '  afterEach(async () => {',
      '    cleanup();',
      '    await allSheetsClosed();',
      '  });',
      "  it('a', () => { stubViewport(false); });",
      '});',
      "describe('own arrow teardown, by reference', () => {",
      '  afterEach(teardown);',
      "  it('b', () => { stubViewport(false); });",
      '});',
      "describe('an imported alias', () => {",
      '  afterEach(done);',
      "  it('c', () => { stubViewport(false); });",
      '});',
      "describe('a helper that settles nothing', () => {",
      '  afterEach(unrelated);',
      "  it('d', () => { stubViewport(false); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['a helper that settles nothing']);
  });
});

/** One block that ends with a plain cleanup() and runs `body` in its test. */
function leaky(body: string): string {
  return file(
    "describe('b', () => {",
    '  afterEach(() => {',
    '    cleanup();',
    '  });',
    `  it('t', () => { ${body} });`,
    '});',
  );
}

describe('findUnsettledSheetTests: what opens a sheet', () => {
  it('sees any component named like an overlay, not only the ones it knows', () => {
    expect([
      findUnsettledSheetTests(leaky('render(<PlanSheet open />);'))[0]?.opens,
      findUnsettledSheetTests(leaky('render(<VoidConfirm reason="x" />);'))[0]?.opens,
      findUnsettledSheetTests(leaky('render(<AccountMenu />);'))[0]?.opens,
      findUnsettledSheetTests(leaky('render(<AccountSelect accounts={[]} />);'))[0]?.opens,
    ]).toStrictEqual(['<PlanSheet', '<VoidConfirm', '<AccountMenu', '<AccountSelect']);
  });

  it('sees a role lookup in any quotes, for menus and options too', () => {
    expect([
      findUnsettledSheetTests(leaky('screen.getByRole(`dialog`);'))[0]?.opens,
      findUnsettledSheetTests(leaky("screen.getAllByRole('menuitem');"))[0]?.opens,
      findUnsettledSheetTests(leaky('screen.queryByRole("option");'))[0]?.opens,
    ]).toStrictEqual(['ByRole(`dialog`', "ByRole('menuitem'", 'ByRole("option"']);
  });

  it('sees a role selector in querySelector', () => {
    expect(findUnsettledSheetTests(leaky('document.querySelector(\'[role="dialog"]\');'))[0]?.opens).toBe(
      '[role="dialog"]',
    );
  });

  it('leaves alone a block that opens nothing, and code in comments or in strings', () => {
    const source = file(
      "describe('inline', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      '  // stubViewport(true) is not needed here: nothing opens.',
      '  const SOURCE = "render(<ConfirmSheet open />); screen.getByRole(\'dialog\');";',
      "  it('reads', () => { render(<p>{SOURCE}</p>); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual([]);
  });
});

describe('findUnsettledSheetTests: which hooks cover which tests', () => {
  it('credits a file-level afterEach to every block', () => {
    const source = file(
      'afterEach(afterSheetTest);',
      "describe('a', () => {",
      "  it('x', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual([]);
  });

  it('judges a nested describe on its own, with the hooks of the blocks around it', () => {
    const source = file(
      "describe('settled outside', () => {",
      '  afterEach(afterSheetTest);',
      "  describe('inner', () => {",
      "    it('x', () => { stubViewport(true); });",
      '  });',
      '});',
      "describe('outer', () => {",
      "  it('reads', () => { render(<p>Hi</p>); });",
      "  describe('inner that leaks', () => {",
      '    afterEach(() => {',
      '      cleanup();',
      '    });',
      "    it('y', () => { stubViewport(false); });",
      '  });',
      '});',
    );
    expect(findUnsettledSheetTests(source)).toStrictEqual([
      { line: 10, title: 'inner that leaks', opens: 'stubViewport(' },
    ]);
  });

  it('judges top-level tests after the last describe on their own', () => {
    const source = file(
      "describe('settles', () => {",
      '  afterEach(afterSheetTest);',
      "  it('a', () => { stubViewport(true); });",
      '});',
      "it('after the blocks', () => {",
      '  render(<ConfirmSheet open />);',
      '});',
    );
    expect(findUnsettledSheetTests(source)).toStrictEqual([
      { line: 6, title: '(file)', opens: '<ConfirmSheet' },
    ]);
  });

  it('counts a helper between blocks only toward the blocks that use it', () => {
    const source = file(
      "describe('before the helper', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  it('a', () => { render(<p>Hi</p>); });",
      '});',
      'function renderSheet(): void {',
      '  render(<ResponsiveSheet open title="File it" />);',
      '}',
      "describe('uses it', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  it('b', () => { renderSheet(); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['uses it']);
  });

  it('flags a file of top-level tests with no describe, as one block', () => {
    const source = ["it('opens', () => {", '  render(<Select label="Day" options={[]} />);', '});'].join(
      '\n',
    );
    expect(findUnsettledSheetTests(source)).toStrictEqual([{ line: 1, title: '(file)', opens: '<Select' }]);
  });
});

/** Every test file in the web app's test project (apps/web/src/**\/*.test.{ts,tsx}). */
const TESTS: Record<string, string> = import.meta.glob('/apps/web/src/**/*.test.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('every sheet test in the web app settles focus (vitest isolate: false)', () => {
  it('scans a real number of test files', () => {
    expect(Object.keys(TESTS).length).toBeGreaterThan(150);
  });

  it('finds no block that may open a sheet, picker or confirmation without settling focus', () => {
    const found = Object.entries(TESTS).flatMap(([path, source]) =>
      findUnsettledSheetTests(source).map(
        (block) => `${path}:${block.line} "${block.title}" (opens: ${block.opens})`,
      ),
    );
    expect(found).toStrictEqual([]);
  });
});
