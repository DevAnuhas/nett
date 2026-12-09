// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Button } from './button';

const LONG = 'Record Rs 12,345,678.90 from Wickramasinghe Arachchige Dona';

function classes(name: string): string[] {
  return screen.getByRole('button', { name }).className.split(' ');
}

const RECORD = 'Record Rs 12,345,678.90 from Ama Perera';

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

  it('never breaks a label inside an amount when it wraps, and keeps the label as its name', () => {
    render(<Button wrap>{RECORD}</Button>);
    const button = screen.getByRole('button', { name: RECORD });
    const kept = [...button.querySelectorAll('span.whitespace-nowrap')].map((span) => span.textContent);
    expect(kept).toStrictEqual(['Rs 12,345,678.90']);
    expect(button.textContent).toBe(RECORD);
  });

  it('leaves a label that is not plain text as it is', () => {
    render(
      <Button wrap>
        <span>Settle up with</span> Ama
      </Button>,
    );
    expect(
      screen.getByRole('button', { name: 'Settle up with Ama' }).querySelector('.whitespace-nowrap'),
    ).toBeNull();
  });

  it('lays a wrapping plain-text label out as one line of text, not pieces side by side', () => {
    // A flex button made "Record", the amount and "from …" separate items: they sat apart with gaps
    // and, too wide together, ran out of both sides of the button instead of wrapping.
    const LONG_NAME = 'Record Rs 12,345,678.90 from Wickramasinghearachchige';
    render(<Button wrap>{LONG_NAME}</Button>);
    const button = screen.getByRole('button', { name: LONG_NAME });
    expect(button.childElementCount).toBe(1);
    const label = button.firstElementChild;
    expect(label?.textContent).toBe(LONG_NAME);
    expect(label?.className.split(' ')).toStrictEqual(expect.arrayContaining(['min-w-0', 'break-words']));
  });
});
