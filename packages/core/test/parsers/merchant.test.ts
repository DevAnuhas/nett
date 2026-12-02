import { describe, expect, it } from 'vitest';
import { array, assert, constantFrom, option, pre, property, string, tuple } from 'fast-check';
import { normalizeMerchant } from '../../src/parsers/index.ts';
import { COUNTRY_CODES, SRI_LANKA_CITIES } from '../../src/parsers/data/places.ts';

describe('normalizeMerchant: examples from the contract and bank formats', () => {
  it.each([
    ['SAMPLE CAFE COLOMBO 05 LK', 'SAMPLE CAFE'],
    ['EXAMPLEHOST.COM* AB12CD +100****0000 US', 'EXAMPLEHOST.COM'],
    ['STRCOLOMBO 01 LK', 'STR'],
    ['SAMPLE MART STRCOLOMBO 01 LK', 'SAMPLE MART STR'],
    ['SAMPLE STORE NUGEGODA COLK', 'SAMPLE STORE'],
    ['CITY OFFICE-1 BR COLOMBO COLK', 'CITY OFFICE-1 BR'],
    ['OTHERBANK OLD ROAD R LK', 'OTHERBANK OLD ROAD R'],
    ['SAMPLE FOOD DELIVERY 852 LK', 'SAMPLE FOOD DELIVERY'],
    ['SAMPLE CAFE 40000001', 'SAMPLE CAFE'],
    ['SAMPLE STORE - NUGEGOD', 'SAMPLE STORE'],
    ['SAMPLE STORE - NUGEGOD 40000003', 'SAMPLE STORE'],
    ['PAYPAL 99999999', 'PAYPAL'],
    ['PAYPAL *SAMPLEGAMES', 'SAMPLEGAMES'],
    ['PAYPAL * SAMPLEGAMES', 'SAMPLEGAMES'],
    ['PAYPAL*SAMPLEGAMES', 'SAMPLEGAMES'],
    ['PAYPAL *SAMPLEGAMES 4029357733 GB', 'SAMPLEGAMES'],
    ['PP*1234CODE', 'CODE'],
    ['PP*1234SAMPLESHOP', 'SAMPLESHOP'],
    ['PP* 1234 SAMPLE SHOP', 'SAMPLE SHOP'],
    ['SAMPLE TELCO PLC', 'SAMPLE TELCO PLC'],
    ['  sample   cafe  ', 'SAMPLE CAFE'],
    ['Sample\tCafe\nColombo 03 lk', 'SAMPLE CAFE'],
    ['SAMPLEAPPS.COM LU', 'SAMPLEAPPS.COM'],
    ['SAMPLE AIRLINE SG', 'SAMPLE AIRLINE'],
    ['SAMPLE BOOKS GB', 'SAMPLE BOOKS'],
    ['AMAZON.COM*AB1CD2EF3', 'AMAZON.COM'],
    ['SAMPLE STORE-NUGEGODA', 'SAMPLE STORE'],
    ['SAMPLE HOTEL MOUNT LAVINIA LK', 'SAMPLE HOTEL'],
    ['SAMPLE BAKERY KANDY LK', 'SAMPLE BAKERY'],
    ['SAMPLE HARDWARE MAHARAG', 'SAMPLE HARDWARE'],
    ['SAMPLE STORE COLOMBOLK', 'SAMPLE STORE'],
    ['SAMPLE STORE COLK', 'SAMPLE STORE'],
    ['CAFÉ SAMPLE', 'CAFÉ SAMPLE'],
    ['ＳＡＭＰＬＥ ＣＡＦＥ', 'SAMPLE CAFE'],
  ])('%j -> %j', (raw, normalised) => {
    expect(normalizeMerchant(raw)).toBe(normalised);
  });
});

describe('normalizeMerchant: things it must not strip', () => {
  it.each([
    ['SAMPLE & CO LK', 'SAMPLE & CO'],
    ['SAMPLE MILK', 'SAMPLE MILK'],
    ['SAMPLE SILK LK', 'SAMPLE SILK'],
    ['CINDERELLA', 'CINDERELLA'],
    ['SAMPLE CINDERELLA LK', 'SAMPLE CINDERELLA'],
    ['SAMPLE*STORE', 'SAMPLE*STORE'],
    ['7 ELEVEN', '7 ELEVEN'],
    ['COLOMBO CITY CENTRE', 'COLOMBO CITY CENTRE'],
    ['EXAMPLEHOST.COM', 'EXAMPLEHOST.COM'],
  ])('%j -> %j', (raw, normalised) => {
    expect(normalizeMerchant(raw)).toBe(normalised);
  });

  it.each([
    ['LK', 'LK'],
    ['COLOMBO 05 LK', 'COLOMBO'],
    ['NUGEGODA COLK', 'NUGEGODA'],
    ['40000001', '40000001'],
    ['PAYPAL *', 'PAYPAL'],
    ['*', '*'],
    ['', ''],
    ['   ', ''],
  ])('never strips down to nothing: %j -> %j', (raw, normalised) => {
    expect(normalizeMerchant(raw)).toBe(normalised);
  });
});

describe('normalizeMerchant: properties', () => {
  const word = constantFrom(
    'SAMPLE',
    'CAFE',
    'STORE',
    'MART',
    'FOOD',
    'DELIVERY',
    'HOUSE',
    'PAYPAL',
    'PP',
    'CO',
    'BR',
  );
  const city = constantFrom(...SRI_LANKA_CITIES);
  const country = constantFrom(...COUNTRY_CODES, 'COLK');
  const noise = constantFrom('40000001', '05', '852', '+100****0000', '* AB12CD', '*AB12CD', '-', '99999999');
  const descriptor = tuple(
    array(word, { minLength: 1, maxLength: 4 }),
    option(city),
    option(noise),
    option(country),
  ).map(([words, c, n, cc]) => [words.join(' '), c, n, cc].filter((x) => x !== null).join(' '));

  it('is idempotent on arbitrary strings', () => {
    assert(
      property(string({ unit: 'binary', maxLength: 60 }), (s) => {
        const once = normalizeMerchant(s);
        expect(normalizeMerchant(once)).toBe(once);
      }),
    );
  });

  it('is idempotent on realistic descriptors', () => {
    assert(
      property(descriptor, (s) => {
        const once = normalizeMerchant(s);
        expect(normalizeMerchant(once)).toBe(once);
      }),
    );
  });

  it('returns upper-case, trimmed, single-spaced text', () => {
    assert(
      property(string({ maxLength: 60 }), (s) => {
        const out = normalizeMerchant(s);
        expect(out).toBe(out.toUpperCase());
        expect(out).toBe(out.trim());
        expect(out).not.toMatch(/\s{2}/u);
      }),
    );
  });

  it('is non-empty whenever the input has a visible character', () => {
    assert(
      property(string({ minLength: 1, maxLength: 40 }), (s) => {
        pre(s.trim() !== '');
        expect(normalizeMerchant(s)).not.toBe('');
      }),
    );
  });

  it('drops a trailing city + country from a merchant name', () => {
    assert(
      property(
        array(constantFrom('SAMPLE', 'CAFE', 'STORE', 'BAKERY'), { minLength: 1, maxLength: 3 }),
        city,
        (words, c) => {
          const name = words.join(' ');
          expect(normalizeMerchant(`${name} ${c} LK`)).toBe(normalizeMerchant(name));
        },
      ),
    );
  });

  it('never throws', () => {
    assert(
      property(string({ unit: 'binary' }), (s) => {
        expect(normalizeMerchant(s)).toBeTypeOf('string');
      }),
    );
  });
});
