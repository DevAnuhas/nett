/**
 * The AI disclosure (ai-disclosure.ts): one source for every app's words about what goes to OpenAI
 * and what never does, with the version a consent records.
 */
import { describe, expect, it } from 'vitest';
import {
  AI_DISCLOSURE,
  AI_DISCLOSURE_FORMATS_DRAFT,
  AI_DISCLOSURE_VERSION,
  LEARNING_SENT,
} from '../src/ai-disclosure.ts';
import {
  SAMPLE_CELL_CHARS,
  SAMPLE_COLUMNS,
  SAMPLE_DATA_ROWS,
  SAMPLE_FALLBACK_ROWS,
  SAMPLE_ROWS_ABOVE,
} from '../src/formats/sample.ts';

function allText(): string[] {
  const d = AI_DISCLOSURE;
  return [d.title, d.intro, d.sentHeading, ...d.sent, d.neverSentHeading, ...d.neverSent, d.control];
}

describe('the AI disclosure', () => {
  it('has a version, and the exported version is that one', () => {
    expect(AI_DISCLOSURE.version.trim()).not.toBe('');
    expect(AI_DISCLOSURE_VERSION).toBe(AI_DISCLOSURE.version);
  });

  it('says it is a draft in its version until the owner approves the words', () => {
    expect(AI_DISCLOSURE.version.includes('draft')).toBe(!AI_DISCLOSURE.approved);
  });

  it('names OpenAI', () => {
    expect(AI_DISCLOSURE.intro).toContain('OpenAI');
    expect(AI_DISCLOSURE.sentHeading).toContain('OpenAI');
  });

  it('says what is sent: descriptors, category names, and the explanation with its names', () => {
    const sent = AI_DISCLOSURE.sent.join(' ');
    expect(sent).toContain('cleaned merchant or payment description');
    expect(sent).toContain('may contain names Nett did not recognise');
    expect(sent).toContain('names of your spending categories');
    expect(sent).toContain('your explanation and follow-up answers, including names');
    expect(sent).toContain('names of your people');
  });

  it('says what never is: numbers, balances, bank messages, who you are, unrelated payments', () => {
    const never = AI_DISCLOSURE.neverSent.join(' ');
    for (const phrase of [
      'Structured account and card identifiers',
      'balances',
      'raw bank messages',
      'bank references and phone numbers',
      'name, email address',
      'Payments outside the window',
    ]) {
      expect(never).toContain(phrase);
    }
  });

  it('says the switch and what off means', () => {
    expect(AI_DISCLOSURE.control).toContain('switch it off in Settings');
    expect(AI_DISCLOSURE.control).toContain('asks you about the rest');
  });

  it('writes Nett with a capital N and nothing else as markup', () => {
    for (const text of allText()) {
      expect(text).not.toMatch(/\bnett\b/u);
      expect(text).not.toMatch(/[<>*_`#]/u);
      expect(text.trim()).toBe(text);
    }
  });

  it('ends every sentence-length line with a full stop', () => {
    const d = AI_DISCLOSURE;
    for (const line of [d.intro, ...d.sent, ...d.neverSent, d.control]) {
      expect(line.endsWith('.')).toBe(true);
    }
  });
});

describe('the learned-formats draft (docs/learned-formats.md §2.5)', () => {
  const draft = AI_DISCLOSURE_FORMATS_DRAFT;

  it('is a draft no consent can name: not approved, and not the current version', () => {
    expect(draft.approved).toBe(false);
    expect(draft.version).toContain('draft');
    expect(draft.version).not.toBe(AI_DISCLOSURE_VERSION);
  });

  it('says it covers learning formats; the approved disclosure does not', () => {
    expect(draft.learnsFormats).toBe(true);
    expect(AI_DISCLOSURE).not.toHaveProperty('learnsFormats');
  });

  it('keeps every approved sentence it still holds true, word for word', () => {
    const d = AI_DISCLOSURE;
    expect({
      title: draft.title,
      intro: draft.intro.slice(0, d.intro.length),
      sentHeading: draft.sentHeading,
      sent: draft.sent.slice(0, d.sent.length),
      neverSentHeading: draft.neverSentHeading,
      neverSentCount: draft.neverSent.length,
      payments: draft.neverSent[2],
      control: draft.control,
    }).toStrictEqual({
      title: d.title,
      intro: d.intro,
      sentHeading: d.sentHeading,
      sent: [...d.sent],
      neverSentHeading: d.neverSentHeading,
      neverSentCount: d.neverSent.length,
      payments: d.neverSent[2],
      control: d.control,
    });
  });

  it('adds the learning sentences after the approved ones', () => {
    expect(draft.sent.slice(AI_DISCLOSURE.sent.length)).toStrictEqual([
      LEARNING_SENT.statements,
      LEARNING_SENT.messages,
      LEARNING_SENT.repeats,
    ]);
  });

  it('keeps the approved scrubbing sentence word for word, scoped to the flows that scrub', () => {
    const [, approved] = AI_DISCLOSURE.neverSent;
    const scrubbing = approved.slice(approved.indexOf('Nett also scrubs'));
    expect(scrubbing).toBe(
      'Nett also scrubs recognised name words and number patterns from the descriptions and labels it supplies.',
    );
    expect(draft.neverSent[1]).toBe(
      `Nett never adds your profile name, email address or internal record IDs to what it sends. In category suggestions and Something else, ${scrubbing}`,
    );
  });

  it('no longer lists your profile name as never sent: a statement or message can carry it as printed', () => {
    expect(draft.neverSent.join(' ')).not.toContain('Your profile name');
    expect(LEARNING_SENT.statements).toContain('your name and address');
    expect(LEARNING_SENT.messages).toContain('yours among them');
  });

  it('says which rows, columns and characters of a statement go, with the numbers sample.ts uses', () => {
    const s = LEARNING_SENT.statements;
    expect(s).not.toContain('from the top of the file');
    expect(s).toContain(
      'Nett sends the kind of file it is and part of one sheet of it (Nett reads a PDF’s pages, including any text in the file that isn’t visible, as one sheet).',
    );
    expect(s).toContain(
      `If Nett finds a table, it sends the row it takes for the table’s column headings, up to ${SAMPLE_ROWS_ABOVE} non-empty rows just above that row and up to ${SAMPLE_DATA_ROWS} non-empty rows after it, wherever they are in the file.`,
    );
    expect(s).toContain(
      `If it finds no table, it sends the first ${SAMPLE_FALLBACK_ROWS} non-empty rows of the first sheet that has any.`,
    );
    expect(s).toContain(
      `It sends at most the first ${SAMPLE_COLUMNS} columns of each row and at most ${SAMPLE_CELL_CHARS} characters of each cell.`,
    );
  });

  it('says what a statement sample masks: email addresses, numbers with their words, month and day names', () => {
    expect(LEARNING_SENT.statements).toContain(
      'Before sending, Nett replaces every email address, and every number in any script together with the rest of the word it is in, where a word ends at a space, punctuation mark or symbol. It also replaces every word that is the name of a month or a day of the week in English, Sinhala or Tamil, or an English short form of one, such as Sept or Weds.',
    );
  });

  it('says what a statement sample keeps: other words as printed, names included, minus long profile-name words', () => {
    expect(LEARNING_SENT.statements).toContain(
      'The other words are sent as the bank printed them. They can include merchant names, the names of people you paid or who paid you, and your name and address, except the words of three letters or more in your profile name, which Nett removes.',
    );
  });

  it('says what a message example is: one message and its sender, masked as a statement is, names included', () => {
    const m = LEARNING_SENT.messages;
    expect(m).toContain('it sends that one message and its sender’s name.');
    expect(m).toContain(
      'In both, Nett first replaces every email address, every number in any script with the rest of the word it is in, and every month and day name in English, Sinhala or Tamil, just as in a statement.',
    );
    expect(m).toContain(
      'Their other words are sent as the bank wrote them and can include merchant names and the names of people, yours among them.',
    );
    expect(m).toContain(
      'One-time codes and messages about codes, passwords, sign-ins or security are never sent.',
    );
  });

  it('no longer promises that bank messages never go, and still excludes codes and identifiers', () => {
    const never = draft.neverSent.join(' ');
    expect(never).not.toContain('raw bank messages');
    expect(never).toContain('One-time codes and security messages.');
    expect(never).toContain(
      'From what Nett supplies: account and card numbers, balances, phone numbers, and the numbers in bank references.',
    );
    // Learning masks a reference's numbers, not its letters: the draft says no more than that.
    expect(never).not.toContain('bank references and phone numbers');
  });

  it('writes Nett with a capital N, no markup, every line a sentence', () => {
    for (const line of [draft.intro, ...draft.sent, ...draft.neverSent, draft.control]) {
      expect(line).not.toMatch(/\bnett\b/u);
      expect(line).not.toMatch(/[<>*_`#]/u);
      expect(line.endsWith('.')).toBe(true);
    }
  });
});
