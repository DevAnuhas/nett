/**
 * A blog post's frontmatter: typed fields between two `---` lines at the top of the file. A title,
 * a date and a summary are required; an author and the draft switch are optional.
 *
 *   ---
 *   title: How Nett checks a balance
 *   date: 2026-12-10
 *   summary: One line that says what the post is about.
 *   author: Who wrote it
 *   draft: true
 *   ---
 *
 * Deliberately not YAML: one `key: value` per line, nothing nested, and anything it does not
 * understand is an error that names the file and the line. A post with a typo in its frontmatter
 * fails the build instead of being published with a missing date or as a non-draft.
 */

export interface Frontmatter {
  title: string;
  /** The day it is published, as written: YYYY-MM-DD. */
  date: string;
  /** One line under the title, and the page's description. */
  summary: string;
  /** Who wrote it, shown under the title. Absent means no name is shown. */
  author: string | null;
  /** A draft is never listed or rendered outside `next dev`. Absent means published. */
  draft: boolean;
}

export interface ParsedPost {
  frontmatter: Frontmatter;
  /** The MDX after the frontmatter, as written. */
  body: string;
}

const FENCE = '---';
const FIELDS = ['title', 'date', 'summary', 'author', 'draft'] as const;
type Field = (typeof FIELDS)[number];

function isField(key: string): key is Field {
  return (FIELDS as readonly string[]).includes(key);
}

/** A value without its surrounding quotes, if it has them. */
function unquote(raw: string, where: string): string {
  const quote = raw.at(0);
  if (quote !== '"' && quote !== "'") return raw;
  if (raw.length < 2 || raw.at(-1) !== quote) throw new Error(`${where} has an unclosed quote`);
  return raw.slice(1, -1);
}

function isRealDay(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === date;
}

function checkDate(value: string, where: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw new Error(`${where} must be YYYY-MM-DD`);
  if (!isRealDay(value)) throw new Error(`${where} is not a real day`);
  return value;
}

function checkDraft(value: string, where: string): boolean {
  if (value !== 'true' && value !== 'false') throw new Error(`${where} must be true or false`);
  return value === 'true';
}

/** The fields of the lines between the fences. `firstLine` is the file line number of the first of them. */
function readFields(
  lines: readonly string[],
  file: string,
  firstLine: number,
): Map<Field, { value: string; where: string }> {
  const fields = new Map<Field, { value: string; where: string }>();
  for (const [index, line] of lines.entries()) {
    const at = `${file}: line ${firstLine + index}:`;
    const colon = line.indexOf(':');
    if (colon === -1) throw new Error(`${at} expected "key: value"`);
    const key = line.slice(0, colon).trim();
    if (!isField(key)) throw new Error(`${at} unknown field "${key}"`);
    if (fields.has(key)) throw new Error(`${at} "${key}" is set twice`);
    const where = `${at} "${key}"`;
    const value = unquote(line.slice(colon + 1).trim(), where).trim();
    if (value === '') throw new Error(`${where} is empty`);
    fields.set(key, { value, where });
  }
  return fields;
}

/** Splits a post into its frontmatter and its body. Throws, naming the file, on anything it does not understand. */
export function parsePost(source: string, file: string): ParsedPost {
  const lines = source.replaceAll('\r\n', '\n').split('\n');
  if (lines[0] !== FENCE) throw new Error(`${file}: must start with a --- line`);
  const close = lines.indexOf(FENCE, 1);
  if (close === -1) throw new Error(`${file}: has no closing --- line`);

  const fields = readFields(lines.slice(1, close), file, 2);
  const required = (key: Field): { value: string; where: string } => {
    const field = fields.get(key);
    if (field === undefined) throw new Error(`${file}: is missing "${key}"`);
    return field;
  };
  const date = required('date');
  const draft = fields.get('draft');
  return {
    frontmatter: {
      title: required('title').value,
      date: checkDate(date.value, date.where),
      summary: required('summary').value,
      author: fields.get('author')?.value ?? null,
      draft: draft === undefined ? false : checkDraft(draft.value, draft.where),
    },
    body: lines.slice(close + 1).join('\n'),
  };
}
