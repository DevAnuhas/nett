// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Button } from './button';

const LONG = 'Record Rs 12,345,678.90 from Wickramasinghe Arachchige Dona';

function classes(name: string): string[] {
  return screen.getByRole('button', { name }).className.split(' ');
}

describe('<Button wrap>', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps a short fixed label on one line, as every button did', () => {
    render(<Button>Save</Button>);
    expect(classes('Save')).toStrictEqual(expect.arrayContaining(['whitespace-nowrap', 'h-11', 'shrink-0']));
  });

  it('lets a label that carries a name or an amount wrap inside the button instead of running out of it', () => {
    render(<Button wrap>{LONG}</Button>);
    const list = classes(LONG);
    expect(list).toStrictEqual(
      expect.arrayContaining(['whitespace-normal', 'h-auto', 'min-h-11', 'max-w-full', 'shrink', 'min-w-0']),
    );
    expect(list).not.toContain('whitespace-nowrap');
    expect(list).not.toContain('h-11');
    expect(list).not.toContain('shrink-0');
  });

  it('keeps each size its touch target when it wraps', () => {
    render(
      <>
        <Button wrap size="lg">
          Large
        </Button>
        <Button wrap size="sm">
          Small
        </Button>
      </>,
    );
    expect(classes('Large')).toContain('min-h-13');
    expect(classes('Small')).toContain('min-h-9');
  });
});
