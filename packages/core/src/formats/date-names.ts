/**
 * Month and weekday names and their short forms, in English, Sinhala and Tamil, and the shape of a
 * word that may be one: what the sample masks (sample.ts), what tells a date from a code in an SMS
 * (sms-filter.ts), and what makes a number part of a date rather than a page number on its own
 * (pdf-table.ts). Pure.
 */

/** Invisible format characters (a zero-width joiner), left out when a word is looked up. */
const FORMAT_CHAR = /\p{Cf}/gu;

/**
 * A word, for names: letters and marks (Sinhala and Tamil vowel signs are marks), joined only by
 * invisible format characters, so Sinhala April and Thursday, written with a zero-width joiner,
 * are one word each. Its edges are any other character, '_' and '.' included, so '03_Nov_2026'
 * has the word 'Nov' where \b found none. Global: use its `source` for a one-off pattern.
 */
export const LETTER_WORD = /[\p{L}\p{M}]+(?:\p{Cf}+[\p{L}\p{M}]+)*/gu;

/** Each month and weekday with its common short forms. */
const ENGLISH_MONTHS = [
  ['January', 'Jan'],
  ['February', 'Feb'],
  ['March', 'Mar'],
  ['April', 'Apr'],
  ['May'],
  ['June', 'Jun'],
  ['July', 'Jul'],
  ['August', 'Aug'],
  ['September', 'Sep', 'Sept'],
  ['October', 'Oct'],
  ['November', 'Nov'],
  ['December', 'Dec'],
].flat();
const ENGLISH_DAYS = [
  ['Monday', 'Mon'],
  ['Tuesday', 'Tue', 'Tues'],
  ['Wednesday', 'Wed', 'Weds'],
  ['Thursday', 'Thu', 'Thur', 'Thurs'],
  ['Friday', 'Fri'],
  ['Saturday', 'Sat'],
  ['Sunday', 'Sun'],
].flat();
/**
 * Gregorian months as written in Sri Lanka. April is usually written with a zero-width joiner
 * (U+200D) after the al-lakuna of ප්; here without one, since a word matches with or without it.
 */
const SINHALA_MONTHS = [
  'ජනවාරි', // January
  'පෙබරවාරි', // February
  'මාර්තු', // March
  'අප්රේල්', // April
  'මැයි', // May
  'ජූනි', // June
  'ජුනි', // June, short u
  'ජූලි', // July
  'ජුලි', // July, short u
  'අගෝස්තු', // August
  'සැප්තැම්බර්', // September
  'ඔක්තෝබර්', // October
  'නොවැම්බර්', // November
  'දෙසැම්බර්', // December
];
/** Thursday, like April, is usually written with a zero-width joiner (U+200D) after බ්. */
const SINHALA_DAYS = [
  'ඉරිදා', // Sunday
  'සඳුදා', // Monday
  'අඟහරුවාදා', // Tuesday
  'බදාදා', // Wednesday
  'බ්රහස්පතින්දා', // Thursday
  'සිකුරාදා', // Friday
  'සෙනසුරාදා', // Saturday
];
/** Gregorian months, with the spellings Sri Lanka uses for February, August and October too. */
const TAMIL_MONTHS = [
  'ஜனவரி', // January
  'பிப்ரவரி', // February
  'பெப்ரவரி', // February, Sri Lanka
  'மார்ச்', // March
  'ஏப்ரல்', // April
  'மே', // May
  'ஜூன்', // June
  'ஜூலை', // July
  'ஆகஸ்ட்', // August
  'ஓகஸ்ட்', // August, Sri Lanka
  'செப்டம்பர்', // September
  'அக்டோபர்', // October
  'ஒக்டோபர்', // October, Sri Lanka
  'நவம்பர்', // November
  'டிசம்பர்', // December
];
/** Each weekday short and in full, with கிழமை (day) joined on as dates print it. */
const TAMIL_DAYS = [
  'ஞாயிறு', // Sunday
  'ஞாயிற்றுக்கிழமை',
  'திங்கள்', // Monday
  'திங்கட்கிழமை',
  'செவ்வாய்', // Tuesday
  'செவ்வாய்க்கிழமை',
  'புதன்', // Wednesday
  'புதன்கிழமை',
  'வியாழன்', // Thursday
  'வியாழக்கிழமை',
  'வெள்ளி', // Friday
  'வெள்ளிக்கிழமை',
  'சனி', // Saturday
  'சனிக்கிழமை',
];

/**
 * How a word is looked up: without invisible format characters (a zero-width joiner or not), in
 * NFKC (a composed or decomposed vowel sign, full-width letters) and lower case.
 */
function nameKey(word: string): string {
  return word.replaceAll(FORMAT_CHAR, '').normalize('NFKC').toLowerCase();
}

const DATE_NAMES: ReadonlySet<string> = new Set(
  [ENGLISH_MONTHS, ENGLISH_DAYS, SINHALA_MONTHS, SINHALA_DAYS, TAMIL_MONTHS, TAMIL_DAYS]
    .flat()
    .map((name) => nameKey(name)),
);

/** A month or weekday name or short form, in English, Sinhala or Tamil ('Nov', 'Saturday'). */
export function isDateName(word: string): boolean {
  return DATE_NAMES.has(nameKey(word));
}
