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

  it('keeps every approved sentence word for word, and adds the learning sentences after them', () => {
    expect(draft.sent.slice(0, AI_DISCLOSURE.sent.length)).toStrictEqual([...AI_DISCLOSURE.sent]);
    expect(draft.sent.slice(AI_DISCLOSURE.sent.length)).toStrictEqual([
      LEARNING_SENT.statements,
      LEARNING_SENT.messages,
      LEARNING_SENT.repeats,
    ]);
    expect(draft.neverSent.slice(1)).toStrictEqual(AI_DISCLOSURE.neverSent.slice(1));
    expect(draft.control).toBe(AI_DISCLOSURE.control);
    expect(draft.intro.startsWith(AI_DISCLOSURE.intro)).toBe(true);
  });

  it('says what a statement sample is: numbers, months and days masked, words as printed', () => {
    const s = LEARNING_SENT.statements;
    expect(s).toContain('up to 19 rows from the top of the file');
    expect(s).toContain('Every number is replaced first, and so are the names of months and days');
    expect(s).toContain('the names of people you paid');
    expect(s).toContain('your name and address as the bank printed them');
    expect(s).toContain('except the words of your profile name, which Nett removes');
  });

  it('says what a message example is: one message, masked, its words can name merchants and people', () => {
    const m = LEARNING_SENT.messages;
    expect(m).toContain('that one message and its sender’s name');
    expect(m).toContain('every number and every month and day name replaced');
    expect(m).toContain('merchant names and the names of people');
    expect(m).toContain(
      'One-time codes and messages about codes, passwords, sign-ins or security are never sent.',
    );
  });

  it('no longer promises that bank messages never go, and still excludes codes and identifiers', () => {
    const never = draft.neverSent.join(' ');
    expect(never).not.toContain('raw bank messages');
    expect(never).toContain('One-time codes and security messages.');
    expect(never).toContain(
      'Structured account and card identifiers, balances, bank references and phone numbers.',
    );
  });

  it('writes Nett with a capital N, no markup, every line a sentence', () => {
    for (const line of [draft.intro, ...draft.sent, ...draft.neverSent, draft.control]) {
      expect(line).not.toMatch(/\bnett\b/u);
      expect(line).not.toMatch(/[<>*_`#]/u);
      expect(line.endsWith('.')).toBe(true);
    }
  });
});
