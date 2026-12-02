/** isCrossSiteRequest: the CSRF check shared by push/subscribe and the Web Share Target. */
import { describe, expect, it } from 'vitest';
import { isCrossSiteRequest } from '../../../src/platform/http.ts';

const APP = 'https://nett.example.test';

function req(headers: Record<string, string>, url = `${APP}/import/share`): Request {
  return new Request(url, { method: 'POST', headers });
}

describe('isCrossSiteRequest', () => {
  it('lets same-origin and browser-initiated requests through', () => {
    const allowed: Record<string, string>[] = [
      {},
      { origin: APP },
      { origin: APP, 'sec-fetch-site': 'same-origin' },
      // The share sheet posting to the share target: a browser-initiated navigation.
      { origin: 'null', 'sec-fetch-site': 'none' },
      { 'sec-fetch-site': 'none' },
      { origin: 'null', 'sec-fetch-site': 'same-origin' },
    ];
    expect(allowed.map((h) => isCrossSiteRequest(req(h), APP))).toStrictEqual(allowed.map(() => false));
  });

  it('refuses other sites, opaque origins a page can produce and look-alike origins', () => {
    const refused: Record<string, string>[] = [
      { 'sec-fetch-site': 'cross-site' },
      { origin: APP, 'sec-fetch-site': 'cross-site' },
      { origin: 'https://evil.example' },
      { origin: 'https://evil.example', 'sec-fetch-site': 'same-site' },
      { origin: 'null' },
      { origin: 'null', 'sec-fetch-site': 'cross-site' },
      { origin: 'null', 'sec-fetch-site': 'same-site' },
      { origin: `${APP}.evil.example` },
      { origin: 'http://nett.example.test' },
      { origin: `${APP}:8443` },
    ];
    expect(refused.map((h) => isCrossSiteRequest(req(h), APP))).toStrictEqual(refused.map(() => true));
  });

  it("falls back to the request's own origin when no app origin is configured", () => {
    expect([
      isCrossSiteRequest(req({ origin: APP }), null),
      isCrossSiteRequest(req({ origin: APP }, 'https://preview.example.test/import/share'), null),
    ]).toStrictEqual([false, true]);
  });
});
