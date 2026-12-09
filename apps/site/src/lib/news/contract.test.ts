import { describe, expect, it } from 'vitest';
import {
  NEWS_CONFIRM_URL,
  NEWS_CONSENT,
  NEWS_FIELDS,
  NEWS_FUNCTION_ORIGIN,
  NEWS_PAGES,
  NEWS_SOURCE,
  NEWS_SUBSCRIBE_URL,
} from './contract';

describe('the contract with the news function', () => {
  it('posts signups and confirmations to the news function, over https', () => {
    expect([NEWS_SUBSCRIBE_URL, NEWS_CONFIRM_URL]).toStrictEqual([
      'https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/news/subscribe',
      'https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/news/confirm',
    ]);
  });

  it('keeps both addresses on one origin, the only other one a form may post to', () => {
    expect([new URL(NEWS_SUBSCRIBE_URL).origin, new URL(NEWS_CONFIRM_URL).origin]).toStrictEqual([
      NEWS_FUNCTION_ORIGIN,
      NEWS_FUNCTION_ORIGIN,
    ]);
  });

  it('names the fields as the function reads them', () => {
    expect([NEWS_FIELDS, NEWS_SOURCE]).toStrictEqual([
      { email: 'email', source: 'source', consentVersion: 'consent_version', token: 't' },
      'footer',
    ]);
  });

  it('has a page for every answer the function gives a form post', () => {
    expect(NEWS_PAGES).toStrictEqual({
      confirm: '/news/confirm',
      checkYourEmail: '/news/check-your-email',
      tryTomorrow: '/news/try-tomorrow',
      formError: '/news/form-error',
      confirmed: '/news/confirmed',
      linkExpired: '/news/link-expired',
    });
  });

  it('versions the words a person agrees to, and says what happens before anything is sent', () => {
    expect({
      version: /^footer-\d{4}-\d{2}-\d{2}$/u.test(NEWS_CONSENT.version),
      agree: NEWS_CONSENT.text.includes('you agree to get Nett news by email'),
      confirmFirst: NEWS_CONSENT.text.includes('nothing more until you confirm'),
      unsubscribe: NEWS_CONSENT.text.includes('unsubscribe from any email'),
    }).toStrictEqual({ version: true, agree: true, confirmFirst: true, unsubscribe: true });
  });
});
