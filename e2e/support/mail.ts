/**
 * Reads auth emails from the local stack's mail catcher (Mailpit's API), the way a person reads their
 * inbox: the code from the subject, the link from the button (D-101). Local only: e2eEnv.mailCatcherUrl.
 */
import { expect } from '@playwright/test';
import { e2eEnv } from './env.ts';

export interface AuthEmail {
  subject: string;
  fromName: string;
  /** The 6-digit code, as the subject shows it. */
  code: string;
  /** The button's link, as a mail client hands it to the browser; null when the email has none. */
  link: string | null;
}

function field(obj: unknown, key: string): unknown {
  return typeof obj === 'object' && obj !== null ? Reflect.get(obj, key) : undefined;
}

function catcher(): string {
  const url = e2eEnv.mailCatcherUrl;
  if (url === null) throw new Error('E2E_MAIL_CATCHER_URL is not set');
  return url;
}

async function json(path: string): Promise<unknown> {
  const res = await fetch(`${catcher()}/api/v1${path}`);
  if (!res.ok) throw new Error(`mail catcher ${path}: ${res.status}`);
  return res.json();
}

async function messageIds(to: string): Promise<string[]> {
  const found = field(await json(`/search?query=${encodeURIComponent(`to:"${to}"`)}`), 'messages');
  return (Array.isArray(found) ? found : []).flatMap((m: unknown) => {
    const id = field(m, 'ID');
    return typeof id === 'string' ? [id] : [];
  });
}

/** The newest email to `to` once there are `count` (default 1), newest first as Mailpit lists. */
export async function emailTo(to: string, count = 1): Promise<AuthEmail> {
  await expect
    .poll(async () => (await messageIds(to)).length, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(count);
  const [id] = await messageIds(to);
  const message = await json(`/message/${id ?? ''}`);
  const subject = String(field(message, 'Subject'));
  const html = String(field(message, 'HTML'));
  const href = /<a href="(?<href>[^"]+)"/u.exec(html)?.groups?.href;
  return {
    subject,
    fromName: String(field(field(message, 'From'), 'Name')),
    code: /^(?<code>\d{6}) /u.exec(subject)?.groups?.code ?? '',
    link: href === undefined ? null : href.replaceAll('&amp;', '&'),
  };
}
