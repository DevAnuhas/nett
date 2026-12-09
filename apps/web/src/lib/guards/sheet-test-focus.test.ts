import { describe, expect, it } from 'vitest';
import { findUnsettledSheetTests } from './sheet-test-focus';

/** The titles of the blocks the guard flags. */
function flagged(source: string): string[] {
  return findUnsettledSheetTests(source).map((block) => block.title);
}

describe('findUnsettledSheetTests', () => {
  it('flags a block that stubs the screen size and ends with a plain cleanup()', () => {
    const source = [
      "describe('<Thing>', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '    vi.unstubAllGlobals();',
      '  });',
      "  it('opens', () => {",
      '    stubViewport(true);',
      '  });',
      '});',
    ].join('\n');
    expect(findUnsettledSheetTests(source)).toStrictEqual([
      { line: 1, title: '<Thing>', opens: 'stubViewport(' },
    ]);
  });

  it('passes a block that settles focus, however its afterEach is written', () => {
    const source = [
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
      '    cleanup();',
      '  });',
      "  it('c', () => { screen.getByRole('alertdialog'); });",
      '});',
    ].join('\n');
    expect(flagged(source)).toStrictEqual([]);
  });

  it('passes an afterEach that settles through a function of the file’s own', () => {
    const source = [
      'async function allSheetsClosed(): Promise<void> {',
      '  await sheetsClosed();',
      '}',
      'function unrelated(): void {',
      '  cleanup();',
      '}',
      "describe('own helper', () => {",
      '  afterEach(async () => {',
      '    await allSheetsClosed();',
      '  });',
      "  it('a', () => { stubViewport(false); });",
      '});',
      "describe('helper that settles nothing', () => {",
      '  afterEach(unrelated);',
      "  it('b', () => { stubViewport(false); });",
      '});',
    ].join('\n');
    expect(flagged(source)).toStrictEqual(['helper that settles nothing']);
  });

  it('checks each block on its own: one that settles does not excuse another that leaks', () => {
    const source = [
      "describe('settles', () => {",
      '  afterEach(afterSheetTest);',
      "  it('a', () => { stubViewport(true); });",
      '});',
      "describe('leaks', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  it('b', async () => { await screen.findByRole('dialog', { name: 'Import' }); });",
      '});',
    ].join('\n');
    expect(findUnsettledSheetTests(source)).toStrictEqual([
      { line: 5, title: 'leaks', opens: "ByRole('dialog'" },
    ]);
  });

  it('counts a shared helper above the first block toward every block', () => {
    const source = [
      'function renderSheet() {',
      '  render(<ResponsiveSheet open title="File it" />);',
      '}',
      "describe('a', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      "  it('x', () => { renderSheet(); });",
      '});',
    ].join('\n');
    expect(flagged(source)).toStrictEqual(['a']);
  });

  it('leaves alone a block that opens nothing, and code in comments', () => {
    const source = [
      "import { afterSheetTest, stubViewport } from '@/lib/testing/sheet';",
      "describe('inline', () => {",
      '  afterEach(() => {',
      '    cleanup();',
      '  });',
      '  // stubViewport(true) is not needed here: nothing opens.',
      "  it('reads', () => { render(<p>Hi</p>); });",
      '});',
    ].join('\n');
    expect(flagged(source)).toStrictEqual([]);
  });

  it('flags a file of top-level tests with no describe, as one block', () => {
    const source = ["it('opens', () => {", '  render(<Select label="Day" options={[]} />);', '});'].join(
      '\n',
    );
    expect(findUnsettledSheetTests(source)).toStrictEqual([{ line: 1, title: '(file)', opens: '<Select' }]);
  });
});

/** Every TSX test file in the web app. */
const TESTS: Record<string, string> = import.meta.glob('/apps/web/src/**/*.test.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/**
 * Blocks that provably open nothing, though the guard's signals say they might, each with why. The
 * key is the file and the block's title.
 */
const OPENS_NOTHING: ReadonlyMap<string, string> = new Map([
  [
    '/apps/web/src/components/people/settle-up-fields.test.tsx <SettleUpFields>',
    'it stubs the screen size for the fields’ layout, but no test opens a picker: they read labels and values',
  ],
  [
    '/apps/web/src/components/institutions/institution-list.test.tsx <InstitutionList> (the bank picker list)',
    'the list is rendered on its own, inline: its listbox is not in a popover or sheet',
  ],
  [
    '/apps/web/src/components/settings/unread-bank-sms-row.test.tsx <UnreadBankSmsRow> (Learn this wording, D-131)',
    'a row with a button: learning answers in a toast, and nothing it renders opens a sheet or confirmation',
  ],
  [
    '/apps/web/src/components/settings/unread-bank-sms.test.tsx <UnreadBankSms> (the messages Nett couldn’t read, to learn their wording, D-131)',
    'a list of those rows and an error state: nothing it renders opens a sheet or confirmation',
  ],
]);

function key(path: string, title: string): string {
  return `${path} ${title}`;
}

describe('every sheet test in the web app settles focus (vitest isolate: false)', () => {
  it('scans a real number of test files', () => {
    expect(Object.keys(TESTS).length).toBeGreaterThan(60);
  });

  it('finds no block that opens a sheet, picker or confirmation without settling focus', () => {
    const found = Object.entries(TESTS).flatMap(([path, source]) =>
      findUnsettledSheetTests(source)
        .filter((block) => !OPENS_NOTHING.has(key(path, block.title)))
        .map((block) => `${path}:${block.line} "${block.title}" (opens: ${block.opens})`),
    );
    expect(found).toStrictEqual([]);
  });

  it('still flags each allowlisted block: delete its entry once it settles or stops looking like it opens', () => {
    const flaggedKeys = new Set(
      Object.entries(TESTS).flatMap(([path, source]) =>
        findUnsettledSheetTests(source).map((block) => key(path, block.title)),
      ),
    );
    expect([...OPENS_NOTHING.keys()].filter((entry) => !flaggedKeys.has(entry))).toStrictEqual([]);
  });
});
