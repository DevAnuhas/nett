/**
 * Place names that card descriptors append to merchant names. normalizeMerchant strips them from
 * the END of a descriptor only, so a merchant called "COLOMBO CITY CENTRE" keeps its name.
 *
 * How to extend (see packages/core/src/parsers/README.md):
 * - Add the town exactly as banks print it, upper-case, in alphabetical order. Multi-word names
 *   are fine ('MOUNT LAVINIA'); spelling variants are separate entries ('WELLAWATTA').
 * - Avoid names that are also common English or brand words: they would be stripped from real
 *   merchant names ending with them. Five letters minimum.
 * - Names of seven letters or more are also stripped when glued to the merchant
 *   ('STRCOLOMBO' -> 'STR') and when truncated to six or more letters ('NUGEGOD').
 * - Add a fixture case to packages/core/test/parsers/merchant.test.ts.
 */
export const SRI_LANKA_CITIES: readonly string[] = [
  'AMPARA',
  'ANURADHAPURA',
  'AVISSAWELLA',
  'BADULLA',
  'BAMBALAPITIYA',
  'BATTARAMULLA',
  'BATTICALOA',
  'BORALESGAMUWA',
  'BORELLA',
  'CHILAW',
  'COLOMBO',
  'DEHIWALA',
  'DEMATAGODA',
  'EMBILIPITIYA',
  'GALLE',
  'GAMPAHA',
  'GRANDPASS',
  'HAMBANTOTA',
  'HOMAGAMA',
  'HORANA',
  'JA-ELA',
  'JAFFNA',
  'KADAWATHA',
  'KADUWELA',
  'KALUTARA',
  'KANDY',
  'KEGALLE',
  'KELANIYA',
  'KESBEWA',
  'KIRIBATHGODA',
  'KIRULAPONE',
  'KOLLUPITIYA',
  'KOTAHENA',
  'KOTTAWA',
  'KOTTE',
  'KURUNEGALA',
  'MAHARAGAMA',
  'MALABE',
  'MARADANA',
  'MATALE',
  'MATARA',
  'MORATUWA',
  'MOUNT LAVINIA',
  'NARAHENPITA',
  'NAWALA',
  'NAWINNA',
  'NEGOMBO',
  'NUGEGODA',
  'NUWARA ELIYA',
  'PANADURA',
  'PANNIPITIYA',
  'PERADENIYA',
  'PETTAH',
  'PILIYANDALA',
  'POLONNARUWA',
  'PUTTALAM',
  'RAGAMA',
  'RAJAGIRIYA',
  'RATMALANA',
  'RATNAPURA',
  'THIMBIRIGASYAYA',
  'TRINCOMALEE',
  'VAVUNIYA',
  'WATTALA',
  'WELLAWATTA',
  'WELLAWATTE',
];

/**
 * Short forms seen glued to a country code at the end of a descriptor ('NUGEGODA COLK' = city
 * field 'CO' + 'LK'). Only stripped in that glued form, never on their own.
 */
export const CITY_ABBREVIATIONS: readonly string[] = ['CO', 'COL', 'CMB'];

/**
 * ISO 3166 alpha-2 codes stripped from the end of descriptors. Deliberately NOT complete: codes
 * that collide with words banks print at the end of names are left out (CO company, BR branch,
 * IT, AT, BE, NO, IS, ME, TO, AM, PM, ID, MT, LT, PL). Add a code only with a fixture.
 */
export const COUNTRY_CODES: readonly string[] = [
  'AE',
  'AU',
  'BD',
  'BH',
  'CA',
  'CH',
  'CN',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EG',
  'ES',
  'FI',
  'FR',
  'GB',
  'GR',
  'HK',
  'IE',
  'IL',
  'IN',
  'JO',
  'JP',
  'KE',
  'KR',
  'KW',
  'LK',
  'LU',
  'MV',
  'MX',
  'MY',
  'NL',
  'NP',
  'NZ',
  'OM',
  'PH',
  'PK',
  'PT',
  'QA',
  'SA',
  'SE',
  'SG',
  'TH',
  'TR',
  'TW',
  'US',
  'VN',
  'ZA',
];
