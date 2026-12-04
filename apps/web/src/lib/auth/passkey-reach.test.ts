import { describe, expect, it } from 'vitest';
import { canOfferPasskey, hostUnderRpId, passkeyReach } from './passkey-reach.ts';

const RP = 'nett-ledger.vercel.app';

describe('hostUnderRpId', () => {
  it('takes the RP ID itself and its subdomains, never a look-alike', () => {
    expect([
      hostUnderRpId('nett-ledger.vercel.app', RP),
      hostUnderRpId('preview.nett-ledger.vercel.app', RP),
      hostUnderRpId('NETT-LEDGER.vercel.app', RP),
      hostUnderRpId('nettledger.com', RP),
      hostUnderRpId('evilnett-ledger.vercel.app', RP),
      hostUnderRpId('nett-ledger.vercel.app.evil.example', RP),
    ]).toStrictEqual([true, true, true, false, false, false]);
  });
});

describe('passkeyReach (D-104)', () => {
  it('is native on the RP ID’s host whatever the browser says, and everywhere when no RP ID is set', () => {
    expect([
      passkeyReach('nett-ledger.vercel.app', RP, { relatedOrigins: false }),
      passkeyReach('nettledger.com', undefined, null),
      passkeyReach('nettledger.com', '', null),
    ]).toStrictEqual(['native', 'native', 'native']);
  });

  it('on another host, believes the browser about Related Origin Requests, and doubts it when silent', () => {
    expect([
      passkeyReach('nettledger.com', RP, { relatedOrigins: true }),
      passkeyReach('nettledger.com', RP, { relatedOrigins: false }),
      passkeyReach('nettledger.com', RP, { conditionalGet: true }),
      passkeyReach('nettledger.com', RP, null),
      passkeyReach('127.0.0.1', 'localhost', null),
    ]).toStrictEqual(['related', 'none', 'unknown', 'unknown', 'unknown']);
  });

  it('offers a passkey only where one is known to work', () => {
    expect(
      (['native', 'related', 'unknown', 'none'] as const).map((reach) => canOfferPasskey(reach)),
    ).toStrictEqual([true, true, false, false]);
  });
});
