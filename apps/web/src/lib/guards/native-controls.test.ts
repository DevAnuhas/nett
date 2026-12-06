import { describe, expect, it } from 'vitest';
import { findNativeControls, stripComments } from './native-controls';

function controlsIn(source: string): number[] {
  return findNativeControls(source).map((c) => c.line);
}

describe('findNativeControls', () => {
  it('finds a native <select>, <option>, <datalist>, <progress> and <meter>', () => {
    const source = [
      '<select name="zone">',
      '  <option value="a">A</option>',
      '<datalist id="x" />',
      '<progress value={1} />',
      '<meter value={1}>',
    ].join('\n');
    expect(controlsIn(source)).toStrictEqual([1, 2, 3, 4, 5]);
  });

  it('finds date, time and the other OS-drawn input types, in any quoting', () => {
    const source = [
      '<input type="date" />',
      '<Input type="datetime-local" />',
      "<input type='time' />",
      "<input type={'checkbox'} />",
      '<input type={`radio`} />',
      '<input type="range" /><input type="color" /><input type="month" /><input type="week" />',
    ].join('\n');
    expect(controlsIn(source)).toStrictEqual([1, 2, 3, 4, 5, 6]);
  });

  it('finds an element whose attributes the formatter wrapped onto the next lines', () => {
    const source = [
      '<select',
      '  name="zone"',
      '  value={zone}',
      '>',
      '  {zones.map((z) => (',
      '    <option',
      '      key={z}',
      '      value={z}',
      '    >',
      '      {z}',
      '    </option>',
      '  ))}',
      '</select>',
      '<progress',
      '  value={1}',
      '/>',
      '<input',
      '  type="date"',
      '/>',
    ].join('\n');
    expect(controlsIn(source)).toStrictEqual([1, 6, 14, 18]);
  });

  it('finds a native type chosen inside an expression, or with spaces around the =', () => {
    const source = [
      "<input type={isDate ? 'date' : 'text'} />",
      '<Input type = "checkbox" />',
      '<input',
      '  type={',
      "    wantsTime ? 'time' : 'text'",
      '  }',
      '/>',
    ].join('\n');
    expect(controlsIn(source)).toStrictEqual([1, 2, 4]);
  });

  it('finds the retired Radix Select import, however it is imported', () => {
    const source = [
      "import { Select } from '@/components/ui/select';",
      "import { Select as SelectPrimitive } from 'radix-ui';",
      'import {',
      '  Popover,',
      '  Select,',
      "} from 'radix-ui';",
      "import * as SelectPrimitive from '@radix-ui/react-select';",
      "import { Popover as PopoverPrimitive } from 'radix-ui';",
    ].join('\n');
    expect(controlsIn(source)).toStrictEqual([1, 2, 3, 7]);
  });

  it('does not take a /* inside a string for a comment that hides what follows', () => {
    const source = [
      '<input type="file" accept="image/*,application/pdf" className="sr-only" />',
      '<select name="zone">',
      '/** A later doc comment. */',
      'const pattern = \'//not a comment\'; <input type="date" />',
    ].join('\n');
    expect(controlsIn(source)).toStrictEqual([2, 4]);
  });

  it("allows nett's own components and the inputs nett styles (text, number, search, file, hidden)", () => {
    const source = [
      '<Select label="Time zone" options={zones} />',
      '<DatePicker label="From" today={today} />',
      '<input type="hidden" name="from" />',
      '<Input type="number" inputMode="numeric" />',
      '<input type="search" /><input type="file" className="sr-only" />',
      "import { Select } from '@/components/nett/select';",
      '<selection />',
    ].join('\n');
    expect(controlsIn(source)).toStrictEqual([]);
  });

  it('ignores comments that mention native controls, keeping line numbers', () => {
    const source = [
      '/** No native <select> anywhere:',
      ' * not even type="date". */',
      '// a <select> would not do',
      "const url = 'https://example.invalid/<select>'; // <select>",
      '<input type="date" />',
    ].join('\n');
    expect(stripComments(source).split('\n')).toHaveLength(5);
    expect(controlsIn(source)).toStrictEqual([4, 5]);
  });
});

/** Every TSX/JSX source file in the web app (tests excluded: they may query for native controls). */
const SOURCES: Record<string, string> = import.meta.glob(
  ['/apps/web/src/**/*.{tsx,jsx}', '!**/*.test.{tsx,jsx}'],
  { query: '?raw', import: 'default', eager: true },
);

describe('the web app has no native form controls (D-054)', () => {
  it('scans a real number of files', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
  });

  it('finds none in apps/web/src', () => {
    const found = Object.entries(SOURCES).flatMap(([path, source]) =>
      findNativeControls(source).map((c) => `${path}:${c.line} ${c.control}`),
    );
    expect(found).toStrictEqual([]);
  });
});
