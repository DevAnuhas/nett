import { describe, expect, it } from 'vitest';
import { institutionOptions } from './options';

describe('institutionOptions', () => {
  it('lists the banks with what nett reads for each, and the wallets as manual', () => {
    const banks = institutionOptions('bank');
    const wallets = institutionOptions('wallet');
    expect(banks.find((b) => b.code === 'combank')?.support).toBe('sms_and_statements');
    expect(banks.find((b) => b.code === 'boc')?.support).toBe('manual');
    expect(banks.every((b) => b.kind === 'bank')).toBe(true);
    expect(wallets.map((w) => [w.code, w.support])).toStrictEqual([
      ['genie', 'manual'],
      ['frimi', 'manual'],
      ['paypal', 'manual'],
    ]);
  });
});
