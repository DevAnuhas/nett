// @vitest-environment happy-dom
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import { INSTITUTIONS } from '@nett/core/institutions.ts';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import HomePage from '@/app/page';
import { INDEPENDENCE_LINE } from '@/lib/institutions';
import { TOOL_REFERENCE } from '@/lib/mcp/reference';
import { APP_URL } from '@/lib/site';

/** What a price for Nett would look like. The demo's own figures are not prices. */
const PRICE = /\d\s?(?:\/|per|a)\s?(?:month|year|mo\b)|free forever|\bpricing\b|free trial/iu;

/** The links and buttons drawn as the page's mint button. */
function primaryButtons(): Element[] {
  return [...document.querySelectorAll('a, button')].filter((element) =>
    element.className.includes('primary'),
  );
}

/** The names on the tiles of the list under this heading: each tile's words, after its mark. */
function banksUnder(heading: string): string[] {
  const list = screen.getByRole('heading', { name: heading }).nextElementSibling;
  return [...(list?.querySelectorAll('li') ?? [])].map((tile) => tile.lastChild?.textContent ?? '');
}

function sectionText(name: string): string {
  return screen.getByRole('region', { name }).textContent;
}

describe('home', () => {
  afterEach(() => {
    cleanup();
  });

  it('has one h1: the headline, going from light to a strong second line', () => {
    render(<HomePage />);
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect({
      count: headings.length,
      text: headings[0]?.textContent,
      strong: headings[0]?.querySelector('strong')?.textContent,
    }).toStrictEqual({ count: 1, text: 'Every rupee, accounted for.', strong: 'accounted for.' });
  });

  it('has one mint button, and before the listing it goes to the download page', () => {
    render(<HomePage />);
    expect(primaryButtons().map((button) => [button.textContent, button.getAttribute('href')])).toStrictEqual(
      [['Get Nett', '/download']],
    );
  });

  it('offers the web app beside it, at its own address', () => {
    render(<HomePage />);
    expect(screen.getByRole('link', { name: 'Use it in your browser' }).getAttribute('href')).toBe(APP_URL);
  });

  it('has the page’s sections in order, each under its own heading', () => {
    render(<HomePage />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toStrictEqual([
      'How it works',
      'Know what is safe to spend today',
      'Your banks',
      'What Nett keeps, and what it doesn’t',
      'Where Nett uses AI',
      'Also in Nett',
      'Bring your own AI agent',
      'See what you can spend today.',
    ]);
  });

  it('explains how it works in three steps', () => {
    render(<HomePage />);
    expect(
      within(screen.getByRole('region', { name: 'How it works' }))
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toStrictEqual([
      'Your bank texts you. Nett files it.',
      'Import a statement. Nett checks it to the cent.',
      'It asks once, then remembers.',
    ]);
  });

  it('never says Safe to spend is exact: whole rupees, and no number before a payday', () => {
    render(<HomePage />);
    const text = sectionText('Know what is safe to spend today');
    expect({
      whole: text.includes('In whole rupees, because cents on an estimate would be false precision.'),
      noGuess: text.includes('Before your first payday lands, Nett shows no number rather than a guess.'),
      preview: text.includes('Safe to spend today goes from Rs 6,103 to Rs 5,253.'),
      cents: /Rs 6,103\.\d/u.test(text),
    }).toStrictEqual({ whole: true, noGuess: true, preview: true, cents: false });
  });

  it('says "reads" only about the banks Nett has a parser for', () => {
    render(<HomePage />);
    expect(banksUnder('Nett reads texts and statements from')).toStrictEqual([
      'Commercial Bank of Ceylon',
      'Sampath Bank',
    ]);
  });

  it('lists every bank and wallet in the catalog as somewhere to add an account, built from the catalog', () => {
    render(<HomePage />);
    expect(banksUnder('Add an account at any of these')).toStrictEqual(
      INSTITUTIONS.filter((row) => row.kind !== 'card').map((row) => row.name),
    );
  });

  it('never counts banks in a way that suggests all are read', () => {
    render(<HomePage />);
    expect(/\b\d+\s+(?:more\s+)?banks\b/iu.exec(document.body.textContent)).toBeNull();
  });

  it('says Nett is independent of every bank, where their logos are', () => {
    render(<HomePage />);
    const banks = sectionText('Your banks');
    expect([
      banks.includes(INDEPENDENCE_LINE),
      banks.includes('Nett never asks for your bank password and never logs in to your bank.'),
    ]).toStrictEqual([true, true]);
  });

  it('says about AI only what the approved disclosure says, word for word', () => {
    render(<HomePage />);
    const text = sectionText('Where Nett uses AI');
    expect([text.includes(AI_DISCLOSURE.intro), text.includes(AI_DISCLOSURE.control)]).toStrictEqual([
      true,
      true,
    ]);
    expect(
      text
        .replace(AI_DISCLOSURE.intro, '')
        .replace(AI_DISCLOSURE.control, '')
        .replace('Where Nett uses AI', ''),
    ).toBe('What Nett sends, and what it leaves out');
  });

  it('counts the agent’s tools from the generated reference, and names real ones with their access', () => {
    render(<HomePage />);
    expect(
      screen.getByRole('link', { name: `All ${TOOL_REFERENCE.tools.length} tools` }).getAttribute('href'),
    ).toBe('/mcp/tools');
    expect(
      ['get_safe_to_spend', 'list_transactions', 'add_transaction'].map(
        (name) => screen.getByText(name).nextElementSibling?.textContent,
      ),
    ).toStrictEqual([
      'Read only · Safe to spend today',
      'Read only · List transactions',
      'Read and write · Add a transaction',
    ]);
  });

  it('shows money out in ink with a true minus, and money in with a plus', () => {
    render(<HomePage />);
    expect({
      out: [...document.querySelectorAll('[data-kind="out"]')].map((amount) => amount.textContent),
      in: [...document.querySelectorAll('[data-kind="in"]')].map((amount) => amount.textContent),
    }).toStrictEqual({ out: ['−Rs 1,250.00', '−Rs 670.00'], in: ['+Rs 5,000.00'] });
  });

  it('states no price, plan or trial, and has no pricing page to link to', () => {
    render(<HomePage />);
    expect(PRICE.exec(document.body.textContent)).toBeNull();
    expect(document.querySelectorAll('a[href*="pric"]')).toHaveLength(0);
  });

  it('closes on the slab with the page’s action again, as an outline and not a second mint button', () => {
    render(<HomePage />);
    const closing = screen.getByRole('region', { name: 'See what you can spend today.' });
    const action = within(closing).getByRole('link', { name: 'Get Nett' });
    expect([action.getAttribute('href'), action.className.includes('secondary')]).toStrictEqual([
      '/download',
      true,
    ]);
  });

  it('gives every picture an alt, empty when the words beside it say it all', () => {
    render(<HomePage />);
    expect([...document.querySelectorAll('img')].filter((image) => !image.hasAttribute('alt'))).toStrictEqual(
      [],
    );
  });

  it('has no form: nothing on Home asks for anything', () => {
    render(<HomePage />);
    expect(document.querySelectorAll('form, input, select, textarea')).toHaveLength(0);
  });
});
