// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import NewsConfirmPage from '@/app/news/confirm/page';
import {
  NEWS_CONFIRM_URL,
  NEWS_CONSENT,
  NEWS_FUNCTION_ORIGIN,
  NEWS_SUBSCRIBE_URL,
} from '@/lib/news/contract';
import { ConfirmForm } from './confirm-form';
import { NewsSignup } from './news-signup';

function form(): HTMLFormElement {
  const found = document.querySelector('form');
  if (found === null) throw new Error('no form on the page');
  return found;
}

/** Every field the form would send, by name, with its type. */
function fields(): Record<string, string> {
  return Object.fromEntries(
    [...form().querySelectorAll('input')].map((input) => [input.getAttribute('name') ?? '', input.type]),
  );
}

/** What the form would post, as a browser encodes it. */
function posted(): Record<string, string> {
  return Object.fromEntries(
    [...form().querySelectorAll('input')].map((input) => [input.getAttribute('name') ?? '', input.value]),
  );
}

/** The confirmation page for a link carrying this token, as the server renders it. */
async function confirmPage(query: Record<string, string | string[]>): Promise<string> {
  const page = await NewsConfirmPage({ params: Promise.resolve({}), searchParams: Promise.resolve(query) });
  const { container } = render(page);
  const html = container.innerHTML;
  cleanup();
  return html;
}

describe('the footer’s news signup', () => {
  afterEach(() => {
    cleanup();
  });

  it('posts a plain form straight to the news function', () => {
    render(<NewsSignup open />);
    expect({
      action: form().getAttribute('action'),
      method: form().getAttribute('method'),
      // No enctype: a browser then sends application/x-www-form-urlencoded, as the function reads.
      enctype: form().getAttribute('enctype'),
    }).toStrictEqual({ action: NEWS_SUBSCRIBE_URL, method: 'post', enctype: null });
  });

  it('sends exactly the three fields the function reads: email, source and consent_version', () => {
    render(<NewsSignup open />);
    expect(fields()).toStrictEqual({ source: 'hidden', consent_version: 'hidden', email: 'text' });
  });

  it('says where the signup happened and which words were read', () => {
    render(<NewsSignup open />);
    expect(posted()).toStrictEqual({ source: 'footer', consent_version: NEWS_CONSENT.version, email: '' });
  });

  it('is one plain text field and one button: nothing ticked, nothing the browser draws', () => {
    render(<NewsSignup open />);
    const field = screen.getByRole('textbox', { name: 'Email address' });
    expect({
      type: field.getAttribute('type'),
      keyboard: field.getAttribute('inputmode'),
      autocomplete: field.getAttribute('autocomplete'),
      prefilled: field.getAttribute('value'),
      checkboxes: document.querySelectorAll('input[type=checkbox], input[type=radio], select').length,
      buttons: screen.getAllByRole('button').map((button) => button.textContent),
    }).toStrictEqual({
      type: 'text',
      keyboard: 'email',
      autocomplete: 'email',
      prefilled: null,
      checkboxes: 0,
      buttons: ['Sign up for news'],
    });
  });

  it('puts the consent beside the button, and ties it to the field', () => {
    render(<NewsSignup open />);
    const field = screen.getByRole('textbox', { name: 'Email address' });
    const consent = document.querySelector(`#${field.getAttribute('aria-describedby')}`);
    expect(consent?.textContent).toContain(NEWS_CONSENT.text);
    expect(screen.getByRole('link', { name: 'How news email works' }).getAttribute('href')).toBe(
      '/privacy#news',
    );
  });

  it('is the footer’s secondary button, never a second primary one', () => {
    render(<NewsSignup open />);
    expect(screen.getByRole('button', { name: 'Sign up for news' }).className).not.toContain('primary');
  });

  it('offers no field while news is not open, and says so', () => {
    render(<NewsSignup open={false} />);
    expect({
      forms: document.querySelectorAll('form').length,
      fields: document.querySelectorAll('input').length,
      says: screen.getByText('News by email is not open yet. Check back soon.').tagName,
      anchor: document.querySelector('#news') !== null,
    }).toStrictEqual({ forms: 0, fields: 0, says: 'P', anchor: true });
  });
});

describe('the confirmation button', () => {
  afterEach(() => {
    cleanup();
  });

  it('posts the email’s token, as field t, to the news function', () => {
    render(<ConfirmForm token="Zm9v.YmFy" />);
    expect({
      action: form().getAttribute('action'),
      method: form().getAttribute('method'),
      posted: posted(),
      fields: fields(),
      button: screen.getByRole('button').textContent,
    }).toStrictEqual({
      action: NEWS_CONFIRM_URL,
      method: 'post',
      posted: { t: 'Zm9v.YmFy' },
      fields: { t: 'hidden' },
      button: 'Confirm my subscription',
    });
  });

  it('posts to the one origin the Content-Security-Policy lets a form reach', () => {
    render(<ConfirmForm token="x" />);
    expect(new URL(form().action).origin).toBe(NEWS_FUNCTION_ORIGIN);
  });
});

describe('the confirmation page', () => {
  it('reveals nothing: the same page for a good token, a bad one and none, but for the token it hands on', async () => {
    const good = await confirmPage({ t: 'good-token' });
    const bad = await confirmPage({ t: 'bad-token!' });
    const none = await confirmPage({});
    expect([
      bad.replace('bad-token!', 'good-token'),
      none.replace('value=""', 'value="good-token"'),
    ]).toStrictEqual([good, good]);
  });

  it('subscribes nobody by being opened: it only shows the button', async () => {
    const html = await confirmPage({ t: 'good-token' });
    expect([
      html.includes('Confirm my subscription'),
      html.includes(`action="${NEWS_CONFIRM_URL}"`),
    ]).toStrictEqual([true, true]);
  });

  it('never embeds something far too long to be a token', async () => {
    const html = await confirmPage({ t: 'x'.repeat(5000) });
    expect(html).not.toContain('xxxxxxxxxx');
  });
});
