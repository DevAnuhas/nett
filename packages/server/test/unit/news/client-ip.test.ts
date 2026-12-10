/**
 * The per-IP limit's key (news/ip.ts clientIp, ipBucket, D-189): Cloudflare's CF-Connecting-IP
 * first, else the last X-Forwarded-For entry (the platform's, after whatever the client sent), never
 * the first; IPv6 by its /64. Documentation addresses only (RFC 5737, RFC 3849).
 */
import { describe, expect, it } from 'vitest';
import { clientIp, ipBucket } from '../../../src/news/ip.ts';

function request(headers: Record<string, string>): Request {
  return new Request('https://sampleref.supabase.test/news/subscribe', { method: 'POST', headers });
}

describe('clientIp', () => {
  it('takes Cloudflare’s address first, else the last X-Forwarded-For entry, never a forged first one', () => {
    expect([
      clientIp(
        request({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1, 203.0.113.9' }),
      ),
      clientIp(request({ 'x-forwarded-for': '198.51.100.1, 192.0.2.44' })),
      clientIp(request({ 'x-forwarded-for': '192.0.2.44' })),
      clientIp(request({ 'x-forwarded-for': 'forged, 192.0.2.44 ' })),
      clientIp(request({})),
      clientIp(request({ 'x-forwarded-for': '192.0.2.44, not-an-ip' })),
    ]).toStrictEqual(['203.0.113.7', '192.0.2.44', '192.0.2.44', '192.0.2.44', null, null]);
  });
});

describe('ipBucket', () => {
  it('keeps an IPv4 address, and keys IPv6 by its /64', () => {
    expect([
      ipBucket('192.0.2.1'),
      ipBucket('2001:db8:aaaa:bbbb:1:2:3:4'),
      ipBucket('2001:DB8:AAAA:BBBB::99'),
      ipBucket('2001:db8::1'),
      ipBucket('2001:0db8:0000:0000:0000:0000:0000:0001'),
      ipBucket('::ffff:192.0.2.7'),
      ipBucket('2001:db8:1:2:3:4:192.0.2.1'),
    ]).toStrictEqual([
      '192.0.2.1',
      '2001:db8:aaaa:bbbb::/64',
      '2001:db8:aaaa:bbbb::/64',
      '2001:db8:0:0::/64',
      '2001:db8:0:0::/64',
      '192.0.2.7',
      '2001:db8:1:2::/64',
    ]);
  });

  it('refuses what is not an address', () => {
    expect(
      [
        '',
        '256.1.1.1',
        '1.2.3',
        '1.2.3.4.5',
        '01.2.3.4',
        'gggg::1',
        '1::2::3',
        '1:2:3:4:5:6:7:8:9',
        ':::',
        'localhost',
      ].map((a) => ipBucket(a)),
    ).toStrictEqual(Array.from({ length: 10 }, () => null));
  });
});
