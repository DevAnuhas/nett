// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useFormSubmit } from './use-form-submit';

function NameForm({ onData }: { onData: (data: FormData) => void }) {
  const { onSubmit, ready } = useFormSubmit(onData);
  return (
    <form onSubmit={onSubmit}>
      <label htmlFor="n">Name</label>
      <input id="n" name="name" defaultValue="" />
      <button type="submit" disabled={!ready}>
        Save
      </button>
    </form>
  );
}

/** Collects what each submit handed over, for one test. */
function collector() {
  const seen: string[] = [];
  const onData = (data: FormData): void => {
    const value = data.get('name');
    seen.push(typeof value === 'string' ? value : '');
  };
  return { seen, onData };
}

describe('useFormSubmit', () => {
  afterEach(() => {
    cleanup();
  });

  it('hands the form data to the handler', () => {
    const { seen, onData } = collector();
    render(<NameForm onData={onData} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Sampath Everyday' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(seen).toStrictEqual(['Sampath Everyday']);
  });

  it('keeps what was typed (no automatic reset), so a refused save loses nothing', () => {
    const { onData } = collector();
    render(<NameForm onData={onData} />);
    const input = screen.getByRole('textbox', { name: 'Name' });
    fireEvent.change(input, { target: { value: 'Sampath Everyday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(input).toHaveProperty('value', 'Sampath Everyday');
  });

  it('is not ready in the server render, so nothing typed or tapped before hydration is lost', () => {
    const { onData } = collector();
    expect(renderToString(<NameForm onData={onData} />)).toMatch(/<button type="submit" disabled=""/u);
  });
});
