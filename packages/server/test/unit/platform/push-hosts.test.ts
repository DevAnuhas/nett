/** Which push endpoints the server will POST to: browser push services only. */
import { assert, domain, property, stringMatching } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PUSH_SERVICE_HOSTS, isPushServiceEndpoint } from '../../../src/access.ts';

const ALLOWED = [...PUSH_SERVICE_HOSTS.exact, ...PUSH_SERVICE_HOSTS.suffix];
const label = stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,20}[a-z0-9])?$/u);

function accepts(endpoint: string): boolean {
  return isPushServiceEndpoint(new URL(endpoint));
}

describe('isPushServiceEndpoint', () => {
  it('accepts any subdomain of a suffix host', () => {
    assert(property(label, (l) => PUSH_SERVICE_HOSTS.suffix.every((h) => accepts(`https://${l}.${h}/x`))));
  });

  it('refuses hosts that only contain an allowed name', () => {
    assert(
      property(label, domain(), (l, d) => {
        const lookAlikes = ALLOWED.flatMap((h) => [
          `https://${h}.${d}/x`,
          `https://${l}${h}/x`,
          `https://${d}/${h}`,
        ]);
        expect(lookAlikes.filter((e) => accepts(e))).toStrictEqual([]);
      }),
    );
  });

  it('refuses http, other ports, credentials and the bare suffix hosts', () => {
    expect(
      [
        'http://fcm.googleapis.com/x',
        'https://fcm.googleapis.com:444/x',
        'https://a:b@fcm.googleapis.com/x',
        ...PUSH_SERVICE_HOSTS.suffix.map((h) => `https://${h}/x`),
      ].map((e) => accepts(e)),
    ).toStrictEqual(Array.from({ length: 3 + PUSH_SERVICE_HOSTS.suffix.length }, () => false));
  });

  it('accepts the exact hosts, explicit default port and upper case included', () => {
    expect(
      ['https://fcm.googleapis.com/fcm/send/x', 'https://FCM.googleapis.com:443/fcm/send/x'].map((e) =>
        accepts(e),
      ),
    ).toStrictEqual([true, true]);
  });
});
