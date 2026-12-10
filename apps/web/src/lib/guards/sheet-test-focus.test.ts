import { describe, expect, it } from 'vitest';
import { findUnsettledSheetTests, findUnsettledSheetTestsInFiles } from './sheet-test-focus';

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
    ]).toStrictEqual(['ByRole(`dialog`)', "ByRole('menuitem')", 'ByRole("option")']);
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

/** A block named `title` whose test stubs the screen size and whose afterEach is a plain cleanup(). */
function leakyBlock(title: string): string[] {
  return [
    `describe('${title}', () => {`,
    '  afterEach(() => {',
    '    cleanup();',
    '  });',
    "  it('opens', () => { stubViewport(true); });",
    '});',
  ];
}

describe('findUnsettledSheetTests: reads the code as code', () => {
  it('is not thrown by a regex with a quote in it', () => {
    expect(flagged(file("const SAID = /it's (here)/u;", ...leakyBlock('after the regex')))).toStrictEqual([
      'after the regex',
    ]);
  });

  it('is not thrown by a regex with an unmatched bracket in it, inside a block that settles', () => {
    const source = file(
      "describe('settles', () => {",
      '  afterEach(afterSheetTest);',
      String.raw`  it('a', () => { expect('(').toMatch(/\(/u); stubViewport(true); });`,
      '});',
      ...leakyBlock('after it'),
    );
    expect(flagged(source)).toStrictEqual(['after it']);
  });

  it('is not thrown by JSX text with an apostrophe', () => {
    const source = file(
      "describe('text', () => {",
      '  afterEach(afterSheetTest);',
      "  it('a', () => { render(<p>Don't</p>); stubViewport(true); });",
      '});',
      ...leakyBlock('after the text'),
    );
    expect(flagged(source)).toStrictEqual(['after the text']);
  });

  it('reads describe.for, skipIf and runIf blocks', () => {
    const source = file(
      "describe.for([1, 2])('for %s', () => {",
      "  it('a', () => { stubViewport(true); });",
      '});',
      "describe.skipIf(false)('skipIf', () => {",
      "  it('b', () => { stubViewport(true); });",
      '});',
      "describe.runIf(true)('runIf', () => {",
      "  it('c', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['for %s', 'skipIf', 'runIf']);
  });

  it('reads a tagged-template .each block', () => {
    const source = file(
      'describe.each`',
      '  wide',
      `  \${true}`,
      "`('wide $wide', ({ wide }) => {",
      "  it('a', () => { stubViewport(wide); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['wide $wide']);
  });

  it('sees a role lookup with type arguments', () => {
    const source = file(
      "describe('typed', () => {",
      "  it('a', () => { screen.getByRole<HTMLElement>('dialog'); });",
      '});',
    );
    expect(findUnsettledSheetTests(source)[0]?.opens).toBe("ByRole('dialog')");
  });

  it('takes a hook written as an expression, and a chained describe.each(…)(…)', () => {
    const source = file(
      "describe.each([true, false])('wide %s', (wide) => {",
      '  afterEach(() => afterSheetTest());',
      "  it('a', () => { stubViewport(wide); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual([]);
  });

  it('counts only a real cleanup(), not a method that shares the name', () => {
    const source = file(
      "describe('a method', () => {",
      '  afterEach(async () => {',
      '    cleanup();',
      '    await focusReturned();',
      '    store.cleanup();',
      '  });',
      "  it('a', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual([]);
  });

  it('trusts the settle names only from lib/testing/sheet, not from any module called sheet', () => {
    const source = [
      "import { stubViewport } from '@/lib/testing/sheet';",
      "import { focusReturned } from '../components/plan/sheet';",
      "describe('another sheet', () => {",
      '  afterEach(async () => {',
      '    cleanup();',
      '    await focusReturned();',
      '  });',
      "  it('a', () => { stubViewport(true); });",
      '});',
    ].join('\n');
    expect(flagged(source)).toStrictEqual(['another sheet']);
  });

  it('does not take a method named test or describe for a test', () => {
    const source = file(
      'const pattern = { test: (run: () => void) => run(), describe: (run: () => void) => run() };',
      'pattern.test(() => render(<ConfirmSheet open />));',
      'pattern.describe(() => render(<ConfirmSheet open />));',
    );
    expect(flagged(source)).toStrictEqual([]);
  });

  it('says so, with the line, when a file does not parse', () => {
    const source = file("describe('broken', () => {", "  it('a', () => { stubViewport(true); ");
    expect(findUnsettledSheetTests(source)[0]).toMatchObject({ line: 3, title: '(unreadable)' });
  });
});

/** One block that ends with a plain cleanup() around `lines` (its tests). */
function plainBlock(...lines: string[]): string {
  return file("describe('b', () => {", '  afterEach(() => {', '    cleanup();', '  });', ...lines, '});');
}

describe('findUnsettledSheetTests: what the parser rewrite must still see', () => {
  it('takes a test whose body is passed by reference', () => {
    const helper = ['function openSheet(): void {', '  stubViewport(true);', '}'];
    expect([
      flagged([...helper, plainBlock("  it('opens', openSheet);")].join('\n')),
      flagged([...helper, plainBlock("  it.each([1, 2])('case %s', openSheet);")].join('\n')),
      flagged(plainBlock("  it('wrapped', withSession(async () => { stubViewport(true); }));")),
      flagged([IMPORTS, ...helper, "it('top-level', openSheet);"].join('\n')),
    ]).toStrictEqual([['b'], ['b'], ['b'], ['(file)']]);
  });

  it('sees an overlay in any segment of a member tag', () => {
    expect([
      findUnsettledSheetTests(plainBlock("  it('a', () => { render(<Dialog.Root open />); });"))[0]?.opens,
      findUnsettledSheetTests(plainBlock("  it('a', () => { render(<Sheet.Content />); });"))[0]?.opens,
      findUnsettledSheetTests(plainBlock("  it('a', () => { render(<DropdownMenu.Root />); });"))[0]?.opens,
      findUnsettledSheetTests(plainBlock("  it('a', () => { render(<Popover.Root />); });"))[0]?.opens,
    ]).toStrictEqual(['<Dialog.Root', '<Sheet.Content', '<DropdownMenu.Root', '<Popover.Root']);
  });

  it('follows values that open, not only functions', () => {
    expect([
      flagged(
        ['const SHEET = <ConfirmSheet open />;', plainBlock("  it('a', () => { render(SHEET); });")].join(
          '\n',
        ),
      ),
      flagged(
        [
          'const ui = { open: () => render(<Sheet />) };',
          plainBlock("  it('a', () => { ui.open(); });"),
        ].join('\n'),
      ),
      flagged(
        [
          'const renderPicker = withProviders(() => render(<InstitutionPicker />));',
          plainBlock("  it('a', () => { renderPicker(); });"),
        ].join('\n'),
      ),
    ]).toStrictEqual([['b'], ['b'], ['b']]);
  });

  it('reads a role selector in a template with substitutions, or in a string joined with +', () => {
    expect([
      findUnsettledSheetTests(
        plainBlock(
          `  it('a', () => { document.querySelector(\`[role="dialog"][aria-label="\${name}"]\`); });`,
        ),
      )[0]?.opens,
      findUnsettledSheetTests(
        plainBlock("  it('a', () => { document.querySelector('[role=\"dialog\"]' + suffix); });"),
      )[0]?.opens,
    ]).toStrictEqual(['[role="dialog"]', '[role="dialog"]']);
  });

  it('sees stubViewport called through a namespace import', () => {
    const source = [
      "import * as sheet from '@/lib/testing/sheet';",
      "describe('b', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  it('a', () => { sheet.stubViewport(true); });",
      '});',
    ].join('\n');
    expect(flagged(source)).toStrictEqual(['b']);
  });

  it('trusts lib/testing/sheet by a relative path from a nested file, and by the alias with its extension', () => {
    const block = [
      "describe('b', () => {",
      '  afterEach(afterSheetTest);',
      "  it('a', () => { stubViewport(true); });",
      '});',
    ];
    const files = {
      '/apps/web/src/components/plan/forms/x.test.tsx': [
        "import { afterSheetTest, stubViewport } from '../../../lib/testing/sheet';",
        ...block,
      ].join('\n'),
      '/apps/web/src/components/y.test.tsx': [
        "import { afterSheetTest, stubViewport } from '@/lib/testing/sheet.ts';",
        ...block,
      ].join('\n'),
    };
    expect(findUnsettledSheetTestsInFiles(files)).toStrictEqual({
      '/apps/web/src/components/plan/forms/x.test.tsx': [],
      '/apps/web/src/components/y.test.tsx': [],
    });
  });
});

describe('findUnsettledSheetTests: where a hook counts', () => {
  it('credits a hook in a function to the block whose body that function is, not to every block', () => {
    const source = file(
      'function settledSuite(): void {',
      '  afterEach(afterSheetTest);',
      "  it('a', () => { stubViewport(true); });",
      '}',
      "describe('settled', settledSuite);",
      "describe('leaky', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  it('y', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['leaky']);
  });

  it('credits a hook in a function only to the blocks that call it', () => {
    const source = file(
      'function useSheetTeardown(): void {',
      '  afterEach(afterSheetTest);',
      '}',
      "describe('a', () => {",
      '  useSheetTeardown();',
      "  it('x', () => { stubViewport(true); });",
      '});',
      "describe('b', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  it('y', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['b']);
  });

  it('resolves a describe body passed by reference to an arrow function of the file’s', () => {
    const source = file(
      'const settledSuite = (): void => {',
      '  afterEach(afterSheetTest);',
      "  it('a', () => { stubViewport(true); });",
      '};',
      "describe('settled', settledSuite);",
      ...leakyBlock('leaky'),
    );
    expect(flagged(source)).toStrictEqual(['leaky']);
  });

  it('credits no block with a hook in a loop, in a callback, or in a function passed along', () => {
    const source = file(
      'function teardown(): void {',
      '  afterEach(afterSheetTest);',
      '}',
      "describe('in a loop', () => {",
      '  for (const done of [afterSheetTest]) afterEach(done);',
      "  it('a', () => { stubViewport(true); });",
      '});',
      "describe('in a callback', () => {",
      '  [afterSheetTest].forEach((done) => afterEach(done));',
      "  it('b', () => { stubViewport(true); });",
      '});',
      "describe('passed along', () => {",
      '  [1].forEach(teardown);',
      "  it('c', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['in a loop', 'in a callback', 'passed along']);
  });

  it('credits neither function when two of the file’s share a name', () => {
    const source = file(
      "describe('a', () => {",
      '  function teardown(): void {',
      '    afterEach(() => {',
      '      cleanup();',
      '    });',
      '  }',
      '  teardown();',
      "  it('x', () => { stubViewport(true); });",
      '});',
      "describe('b', () => {",
      '  function teardown(): void {',
      '    afterEach(afterSheetTest);',
      '  }',
      '  teardown();',
      "  it('y', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['a', 'b']);
  });

  it('ends on a function that reaches itself', () => {
    const source = file(
      'function suite(): void {',
      "  describe('again', () => {",
      '    suite();',
      "    it('a', () => { stubViewport(true); });",
      '  });',
      '}',
      'suite();',
    );
    expect(flagged(source)).toStrictEqual(['again']);
  });

  it('reports a describe that two blocks share once', () => {
    const source = file(
      'function shared(): void {',
      "  describe('shared', () => {",
      "    it('a', () => { stubViewport(true); });",
      '  });',
      '}',
      "describe('one', () => {",
      '  shared();',
      '});',
      "describe('two', () => {",
      '  shared();',
      '});',
    );
    expect(findUnsettledSheetTests(source)).toStrictEqual([
      { line: 3, title: 'shared', opens: 'stubViewport(' },
    ]);
  });
});

describe('findUnsettledSheetTests: openers in other shapes', () => {
  it('sees a role or a selector held in a constant of the file’s', () => {
    expect([
      findUnsettledSheetTests(
        [
          'const DIALOG = \'[role="dialog"]\';',
          plainBlock("  it('a', () => { document.querySelector(DIALOG); });"),
        ].join('\n'),
      )[0]?.opens,
      findUnsettledSheetTests(
        ["const ROLE = 'dialog' as const;", plainBlock("  it('a', () => { screen.getByRole(ROLE); });")].join(
          '\n',
        ),
      )[0]?.opens,
    ]).toStrictEqual(['[role="dialog"]', 'ByRole(ROLE)']);
  });

  it('sees a class of the file’s whose method opens, used through an instance', () => {
    const source = [
      'class SheetPage {',
      '  open(): void {',
      '    render(<ConfirmSheet open />);',
      '  }',
      '}',
      'const page = new SheetPage();',
      plainBlock("  it('a', () => { page.open(); });"),
    ].join('\n');
    expect(flagged(source)).toStrictEqual(['b']);
  });

  it('sees an opener the file destructures', () => {
    const source = [
      'function setup() {',
      '  return { open: () => render(<ConfirmSheet open />) };',
      '}',
      'const { open } = setup();',
      plainBlock("  it('a', () => { open(); });"),
    ].join('\n');
    expect(flagged(source)).toStrictEqual(['b']);
  });

  it('sees an overlay in a describe.each table', () => {
    const source = file(
      "describe.each([{ ui: <ConfirmSheet open /> }])('table', ({ ui }) => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  it('a', () => { render(ui); });",
      '});',
    );
    expect(findUnsettledSheetTests(source)).toStrictEqual([
      { line: 2, title: 'table', opens: '<ConfirmSheet' },
    ]);
  });

  it('reads tests written with the file’s own test.extend, whose fixture opens', () => {
    const source = file(
      'const sheetTest = test.extend({',
      '  sheet: async ({}, use) => {',
      '    render(<ConfirmSheet open />);',
      '    await use(null);',
      '  },',
      '});',
      "describe('fixture', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  sheetTest('a', ({ sheet }) => { expect(sheet).toBeNull(); });",
      '});',
    );
    expect(findUnsettledSheetTests(source)).toStrictEqual([
      { line: 8, title: 'fixture', opens: 'sheetTest (opens)' },
    ]);
  });
});

describe('findUnsettledSheetTests: more ways to open and to settle', () => {
  it('reads a role selector however the argument is written, and a role however it is cast', () => {
    expect([
      findUnsettledSheetTests(
        plainBlock("  it('a', () => { document.querySelector(('[role=\"dialog\"]')); });"),
      )[0]?.opens,
      findUnsettledSheetTests(
        plainBlock("  it('a', () => { document.querySelector('[role=\"dialog\"]'.concat(suffix)); });"),
      )[0]?.opens,
      findUnsettledSheetTests(plainBlock("  it('a', () => { screen.getByRole('dialog' as const); });"))[0]
        ?.opens,
      findUnsettledSheetTests(
        plainBlock("  it('a', () => { document.querySelector('[ role = \"dialog\" ]'); });"),
      )[0]?.opens,
    ]).toStrictEqual([
      '[role="dialog"]',
      '[role="dialog"]',
      "ByRole('dialog' as const)",
      '[ role = "dialog" ]',
    ]);
  });

  it('sees stubViewport under an alias, and by element access', () => {
    const aliased = [
      "import { stubViewport as wide } from '@/lib/testing/sheet';",
      "describe('b', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  it('a', () => { wide(true); });",
      '});',
    ].join('\n');
    const indexed = [
      "import * as sheet from '@/lib/testing/sheet';",
      "describe('b', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  it('a', () => { sheet['stubViewport'](true); });",
      '});',
    ].join('\n');
    expect([flagged(aliased), flagged(indexed)]).toStrictEqual([['b'], ['b']]);
  });

  it('takes the settle names through a namespace import, by reference or called', () => {
    const source = [
      "import * as sheet from '@/lib/testing/sheet';",
      "describe('by reference', () => {",
      '  afterEach(sheet.afterSheetTest);',
      "  it('a', () => { sheet.stubViewport(true); });",
      '});',
      "describe('called', () => {",
      '  afterEach(async () => {',
      '    await sheet.afterSheetTest();',
      '  });',
      "  it('b', () => { sheet.stubViewport(true); });",
      '});',
      "describe('after cleanup', () => {",
      '  afterEach(async () => {',
      '    cleanup();',
      '    await sheet.focusReturned();',
      '  });',
      "  it('c', () => { sheet.stubViewport(true); });",
      '});',
    ].join('\n');
    expect(flagged(source)).toStrictEqual([]);
  });
});

/** A child block whose test opens nothing and whose afterEach is a plain cleanup(). */
const PLAIN_CHILD = [
  "  describe('child', () => {",
  '    afterEach(() => {',
  '      cleanup();',
  '    });',
  "    it('x', () => { expect(1).toBe(1); });",
  '  });',
];

describe('findUnsettledSheetTests: a before hook opens wherever it is written', () => {
  it('passes a parent’s opener to its children from a condition, a loop, a callback or a helper', () => {
    const helper = ['function useWide(): void {', '  beforeEach(() => { stubViewport(true); });', '}'];
    expect([
      flagged(
        file(
          "describe.each([true, false])('wide %s', (wide) => {",
          '  if (wide) {',
          '    beforeEach(() => { stubViewport(true); });',
          '  }',
          ...PLAIN_CHILD,
          '});',
        ),
      ),
      flagged(
        file(
          'for (const wide of [true]) beforeEach(() => { stubViewport(wide); });',
          ...PLAIN_CHILD.map((line) => line.slice(2)),
        ),
      ),
      flagged(
        file(
          "describe('parent', () => {",
          '  [true].forEach((wide) => {',
          '    beforeEach(() => { stubViewport(wide); });',
          '  });',
          ...PLAIN_CHILD,
          '});',
        ),
      ),
      flagged(
        file(
          ...helper,
          "describe('parent', () => {",
          '  for (const _ of [1]) useWide();',
          ...PLAIN_CHILD,
          '});',
        ),
      ),
      flagged(
        file(
          ...helper,
          'const wide = true;',
          'if (wide) useWide();',
          ...PLAIN_CHILD.map((line) => line.slice(2)),
        ),
      ),
    ]).toStrictEqual([['child'], ['child'], ['child'], ['child'], ['child']]);
  });
});

/** Describe `a` uses a name `td` bound in some other way; describe `b` has a function td that settles. */
function sharedName(...inA: string[]): string {
  return file(
    "describe('a', () => {",
    ...inA,
    "  it('x', () => { stubViewport(true); });",
    '});',
    "describe('b', () => {",
    '  function td(): void {',
    '    afterEach(afterSheetTest);',
    '  }',
    '  td();',
    "  it('y', () => { stubViewport(true); });",
    '});',
  );
}

describe('findUnsettledSheetTests: a name bound more than once', () => {
  it('credits no function whose name is also bound some other way in the file', () => {
    expect([
      flagged(sharedName('  const { td } = harness();', '  td();')),
      flagged(sharedName('  const td = makeTeardown();', '  td();')),
      flagged(["import { td } from './harness';", sharedName('  td();')].join('\n')),
      flagged(
        sharedName('  td();').replace(
          "describe('a', () => {",
          "describe.each([harness().td])('a', (td) => {",
        ),
      ),
    ]).toStrictEqual([
      ['a', 'b'],
      ['a', 'b'],
      ['a', 'b'],
      ['a', 'b'],
    ]);
  });

  it('settles by no name that is also bound some other way in the file', () => {
    const source = file(
      "describe('a', () => {",
      '  const { done } = harness();',
      '  afterEach(done);',
      "  it('x', () => { stubViewport(true); });",
      '});',
      "describe('b', () => {",
      '  async function done(): Promise<void> {',
      '    await afterSheetTest();',
      '  }',
      '  afterEach(done);',
      "  it('y', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['a', 'b']);
  });

  it('takes a function’s overloads and its implementation as one', () => {
    const source = file(
      'function td(): void;',
      'function td(on: boolean): void;',
      'function td(_on?: boolean): void {',
      '  afterEach(afterSheetTest);',
      '}',
      "describe('overloaded', () => {",
      '  td();',
      "  it('a', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual([]);
  });
});

describe('findUnsettledSheetTests: an afterEach after an early exit', () => {
  it('credits no afterEach that a return or a throw before it may skip, but a return in a nested function does not count', () => {
    const source = file(
      'function skipped(on: boolean): void {',
      '  if (!on) return;',
      '  afterEach(afterSheetTest);',
      '}',
      'function thrown(on: boolean): void {',
      "  if (!on) throw new Error('off');",
      '  afterEach(afterSheetTest);',
      '}',
      'function nested(): void {',
      '  const ready = (): boolean => {',
      '    return true;',
      '  };',
      '  afterEach(afterSheetTest);',
      '  ready();',
      '}',
      "describe('e', () => {",
      '  skipped(false);',
      "  it('a', () => { stubViewport(true); });",
      '});',
      "describe('f', () => {",
      '  thrown(false);',
      "  it('b', () => { stubViewport(true); });",
      '});',
      "describe('g', () => {",
      '  nested();',
      "  it('c', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['e', 'f']);
  });
});

describe('findUnsettledSheetTests: a describe whose body is not in this file', () => {
  it('reports one inside or as an opening block, unless something around it settles', () => {
    const source = file(
      "import { sharedSuite, suites } from './shared';",
      "describe('outer', () => {",
      '  beforeEach(() => { stubViewport(true); });',
      "  describe('imp', sharedSuite);",
      "  describe('ns', suites.x);",
      '});',
      "describe.each([{ ui: <ConfirmSheet open /> }])('table', sharedSuite);",
      "describe('settled outer', () => {",
      '  beforeEach(() => { stubViewport(true); });',
      '  afterEach(afterSheetTest);',
      "  describe('settled', sharedSuite);",
      '});',
    );
    const unread = 'its body is not in this file';
    expect(findUnsettledSheetTests(source)).toStrictEqual([
      { line: 5, title: 'imp', opens: unread },
      { line: 6, title: 'ns', opens: unread },
      { line: 8, title: 'table', opens: unread },
    ]);
  });

  it('leaves one alone in a file where nothing opens', () => {
    const source = file("import { sharedSuite } from './shared';", "describe('quiet', sharedSuite);");
    expect(flagged(source)).toStrictEqual([]);
  });
});

/** A block that opens, with this afterEach body. */
function afterBody(...body: string[]): string {
  return file(
    "describe('b', () => {",
    '  afterEach(async () => {',
    ...body.map((line) => `    ${line}`),
    '  });',
    "  it('a', () => { stubViewport(true); });",
    '});',
  );
}

describe('findUnsettledSheetTests: a settle call counts only as an awaited statement of the hook', () => {
  it('flags a settle call in a condition, in a callback, after an early return, or not awaited', () => {
    expect([
      flagged(afterBody('cleanup();', 'if (shown) await focusReturned();')),
      flagged(afterBody('if (shown) await afterSheetTest();')),
      flagged(afterBody('cleanup();', '[1].forEach(async () => { await focusReturned(); });')),
      flagged(afterBody('cleanup();', 'if (!shown) return;', 'await focusReturned();')),
      flagged(afterBody('cleanup();', 'void focusReturned();')),
      flagged(afterBody('afterSheetTest();')),
    ]).toStrictEqual([['b'], ['b'], ['b'], ['b'], ['b'], ['b']]);
  });

  it('passes a settle call the hook returns, or awaits after its cleanup()', () => {
    const returned = file(
      "describe('b', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '    return focusReturned();',
      '  });',
      "  it('a', () => { stubViewport(true); });",
      '});',
    );
    expect([flagged(returned), flagged(afterBody('cleanup();', 'await sheetsClosed();'))]).toStrictEqual([
      [],
      [],
    ]);
  });
});

/** A file function that ends a sheet test in full, and one that only unmounts. */
const OWN_TEARDOWNS = [
  'async function td(): Promise<void> {',
  '  cleanup();',
  '  await focusReturned();',
  '}',
  'function unmountAll(): void {',
  '  cleanup();',
  '}',
];

describe('findUnsettledSheetTests: a hook settles only after its last unmount (a cleanup(), a teardown, or a function of the file’s that unmounts)', () => {
  it('flags a sheet rendered and unmounted again after a teardown, the file’s own one too', () => {
    expect([
      flagged(afterBody('await afterSheetTest();', 'render(<ConfirmSheet open />);', 'cleanup();')),
      flagged(
        [...OWN_TEARDOWNS, afterBody('await td();', 'render(<ConfirmSheet open />);', 'cleanup();')].join(
          '\n',
        ),
      ),
      flagged(afterBody('await afterSheetTest();', 'cleanup();')),
    ]).toStrictEqual([['b'], ['b'], ['b']]);
  });

  it('flags an unmount through a function of the file’s after the settle', () => {
    expect(
      flagged(
        [
          ...OWN_TEARDOWNS,
          afterBody(
            'cleanup();',
            'await focusReturned();',
            'render(<ConfirmSheet open />);',
            'unmountAll();',
          ),
        ].join('\n'),
      ),
    ).toStrictEqual(['b']);
  });

  it('passes a teardown or a settle after the last unmount, whichever unmounts last', () => {
    expect([
      flagged(afterBody('await sheetsClosed();', 'await afterSheetTest();')),
      flagged([...OWN_TEARDOWNS, afterBody('cleanup();', 'await td();')].join('\n')),
      flagged([...OWN_TEARDOWNS, afterBody('unmountAll();', 'await focusReturned();')].join('\n')),
    ]).toStrictEqual([[], [], []]);
  });

  it('flags a sheet rendered and unmounted again after the settle, and a cleanup() after it in a condition', () => {
    expect([
      flagged(
        afterBody('cleanup();', 'await focusReturned();', 'render(<ConfirmSheet open />);', 'cleanup();'),
      ),
      flagged(afterBody('cleanup();', 'await focusReturned();', 'if (shown) cleanup();')),
      flagged(afterBody('if (shown) cleanup();', 'await focusReturned();')),
    ]).toStrictEqual([['b'], ['b'], ['b']]);
  });

  it('passes a settle call after the last of several cleanup() calls', () => {
    expect(flagged(afterBody('cleanup();', 'cleanup();', 'await focusReturned();'))).toStrictEqual([]);
  });
});

/** A block written with vitest's names imported under others, whose afterEach runs `teardown`. */
function aliasedVitest(teardown: string): string {
  return [
    IMPORTS,
    "import { afterEach as teardown, beforeEach as setup, describe as suite, it as check } from 'vitest';",
    "suite('aliased', () => {",
    '  setup(() => { stubViewport(true); });',
    `  teardown(${teardown});`,
    "  check('a', () => { expect(1).toBe(1); });",
    '});',
  ].join('\n');
}

/** A block written with vitest's names through a namespace import, whose afterEach runs `teardown`. */
function namespacedVitest(teardown: string): string {
  return [
    IMPORTS,
    "import * as vitest from 'vitest';",
    "vitest.describe('namespaced', () => {",
    '  vitest.beforeEach(() => { stubViewport(true); });',
    `  vitest.afterEach(${teardown});`,
    "  vitest.it.each([1])('a %s', () => { expect(1).toBe(1); });",
    '});',
  ].join('\n');
}

/** The titles flagged in a file of `hook` and one top-level test that opens nothing itself. */
function aroundFlagged(...hook: string[]): string[] {
  return flagged([IMPORTS, ...hook, "it('a', () => { expect(1).toBe(1); });"].join('\n'));
}

/** A block that opens, under `hooks` of its own (after any file-level `outside` lines). */
function blockUnder(outside: string[], ...hooks: string[]): string {
  return file(
    ...outside,
    "describe('b', () => {",
    ...hooks.map((line) => `  ${line}`),
    "  it('a', () => { stubViewport(true); });",
    '});',
  );
}

describe('findUnsettledSheetTests: a block’s after hooks, judged together in the order they run', () => {
  it('flags an unmount that runs after the settle in another hook: the block’s own, the file’s, or an aroundEach’s', () => {
    const plainFirst = ['afterEach(() => {', '  cleanup();', '});', 'afterEach(afterSheetTest);'];
    const remountFirst = [
      'afterEach(() => {',
      '  render(<ConfirmSheet open />);',
      '  cleanup();',
      '});',
      'afterEach(afterSheetTest);',
    ];
    expect([
      flagged(blockUnder([], ...plainFirst)),
      flagged(blockUnder([], ...remountFirst)),
      flagged(
        blockUnder(
          ['afterEach(() => {', '  render(<ConfirmSheet open />);', '  cleanup();', '});'],
          'afterEach(afterSheetTest);',
        ),
      ),
      flagged(
        blockUnder(
          [
            'aroundEach(async (run) => {',
            '  await run();',
            '  render(<ConfirmSheet open />);',
            '  cleanup();',
            '});',
          ],
          'afterEach(afterSheetTest);',
        ),
      ),
    ]).toStrictEqual([['b'], ['b'], ['b'], ['b']]);
  });

  it('passes a settle in another hook that runs after the unmount', () => {
    expect([
      flagged(
        blockUnder(
          [],
          'afterEach(async () => {',
          '  await focusReturned();',
          '});',
          'afterEach(() => {',
          '  cleanup();',
          '});',
        ),
      ),
      flagged(
        blockUnder(
          ['afterEach(async () => {', '  await focusReturned();', '});'],
          'afterEach(() => {',
          '  cleanup();',
          '});',
        ),
      ),
      flagged(
        blockUnder(
          ['aroundEach(async (run) => {', '  await run();', '  await focusReturned();', '});'],
          'afterEach(() => {',
          '  cleanup();',
          '});',
        ),
      ),
    ]).toStrictEqual([[], [], []]);
  });

  it('flags anything that opens after the last settle, in the hook or a function of the file’s it awaits', () => {
    expect([
      flagged(afterBody('await afterSheetTest();', 'render(<ConfirmSheet open />);')),
      flagged(
        [
          'async function s(): Promise<void> {',
          '  await focusReturned();',
          '  render(<ConfirmSheet open />);',
          '}',
          afterBody('cleanup();', 'await s();'),
        ].join('\n'),
      ),
      flagged(
        blockUnder(
          [],
          'afterEach(() => {',
          '  render(<ConfirmSheet open />);',
          '});',
          'afterEach(afterSheetTest);',
        ),
      ),
    ]).toStrictEqual([['b'], ['b'], ['b']]);
  });
});

/** A file whose aroundEach is its own function `wrap`, which does `after` after its test runs. */
function aroundByName(after: string): string {
  return [
    IMPORTS,
    'async function wrap(run: () => Promise<void>): Promise<void> {',
    '  stubViewport(true);',
    '  await run();',
    `  ${after}`,
    '}',
    'aroundEach(wrap);',
    "it('a', () => { expect(1).toBe(1); });",
  ].join('\n');
}

/** A leaky block named `d`, opened with `opener` (vitest's `suite` imported). */
function leakyUnder(opener: string): string {
  return [
    IMPORTS,
    "import { suite } from 'vitest';",
    `${opener}('d', () => {`,
    '  afterEach(() => {',
    '    cleanup();',
    '  });',
    "  it('a', () => { stubViewport(true); });",
    '});',
  ].join('\n');
}

describe('findUnsettledSheetTests: more of vitest’s names', () => {
  it('reads an aroundEach given a function of the file’s by reference', () => {
    expect([
      flagged(aroundByName('await afterSheetTest();')),
      flagged(aroundByName('cleanup();')),
    ]).toStrictEqual([[], ['(file)']]);
  });

  it('reads test.describe, test.suite and an imported suite as describes', () => {
    expect([
      flagged(leakyUnder('test.describe')),
      flagged(leakyUnder('test.suite')),
      flagged(leakyUnder('suite')),
    ]).toStrictEqual([['d'], ['d'], ['d']]);
  });

  it('reads a vitest hook a describe keeps under another name, in the chain in its run order', () => {
    expect([
      flagged(blockUnder([], 'const after = afterEach;', 'after(afterSheetTest);')),
      flagged(
        blockUnder(
          [],
          'const after = afterEach;',
          'after(() => {',
          '  cleanup();',
          '});',
          'after(afterSheetTest);',
        ),
      ),
    ]).toStrictEqual([[], ['b']]);
  });

  it('reads a vitest name the file keeps under another, at any level', () => {
    const source = file(
      'const setup = beforeEach;',
      'setup(() => { stubViewport(true); });',
      ...PLAIN_CHILD.map((line) => line.slice(2)),
    );
    expect(flagged(source)).toStrictEqual(['child']);
  });
});

describe('findUnsettledSheetTests: aroundEach and aroundAll', () => {
  it('opens through an aroundEach or an aroundAll, and settles only after an aroundEach’s await run()', () => {
    expect([
      aroundFlagged('aroundEach(async (run) => {', '  stubViewport(true);', '  await run();', '});'),
      aroundFlagged(
        'aroundEach(async (run) => {',
        '  stubViewport(true);',
        '  await run();',
        '  await afterSheetTest();',
        '});',
      ),
      aroundFlagged(
        'aroundEach(async (run) => {',
        '  await afterSheetTest();',
        '  stubViewport(true);',
        '  await run();',
        '});',
      ),
      aroundFlagged(
        'aroundEach(async (run) => {',
        '  stubViewport(true);',
        '  await wrap(() => run());',
        '  await afterSheetTest();',
        '});',
      ),
      aroundFlagged(
        'aroundAll(async (runSuite) => {',
        '  stubViewport(true);',
        '  await runSuite();',
        '  await afterSheetTest();',
        '});',
      ),
    ]).toStrictEqual([['(file)'], [], ['(file)'], ['(file)'], ['(file)']]);
  });
});

describe('findUnsettledSheetTests: hooks on a test', () => {
  it('reads test.beforeEach as a hook that opens, not as a test', () => {
    const source = file(
      "describe('parent', () => {",
      '  test.beforeEach(() => { stubViewport(true); });',
      ...PLAIN_CHILD,
      '});',
    );
    expect(flagged(source)).toStrictEqual(['child']);
  });

  it('reads an extended test’s afterEach as a hook that settles', () => {
    const source = file(
      'const sheetTest = test.extend({});',
      "describe('x', () => {",
      '  sheetTest.afterEach(afterSheetTest);',
      "  sheetTest('a', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual([]);
  });
});

describe('findUnsettledSheetTests: vitest’s names under the file’s own', () => {
  it('reads describe, it and the hooks imported under another name, or through a namespace', () => {
    const plain = '() => { cleanup(); }';
    expect([
      flagged(aliasedVitest(plain)),
      flagged(aliasedVitest('afterSheetTest')),
      flagged(namespacedVitest(plain)),
      flagged(namespacedVitest('afterSheetTest')),
    ]).toStrictEqual([['aliased'], [], ['namespaced'], []]);
  });
});

describe('findUnsettledSheetTests: a function name assigned again', () => {
  it('credits no hook to a name assigned after its declaration', () => {
    const source = file(
      'let td = (): void => {',
      '  afterEach(afterSheetTest);',
      '};',
      'td = (): void => {};',
      "describe('r', () => {",
      '  td();',
      "  it('a', () => { stubViewport(true); });",
      '});',
    );
    expect(flagged(source)).toStrictEqual(['r']);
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
    // One run of TypeScript's parser over every file, each under its own path (relative imports resolve).
    const found = Object.entries(findUnsettledSheetTestsInFiles(TESTS)).flatMap(([path, blocks]) =>
      blocks.map((block) => `${path}:${block.line} "${block.title}" (opens: ${block.opens})`),
    );
    expect(found).toStrictEqual([]);
  });
});
