/**
 * The AI disclosure (ai-disclosure.ts): one source for every app's words about what goes to OpenAI
 * and what never does, with the version a consent records.
 */
import { describe, expect, it } from 'vitest';
import { AI_DISCLOSURE, AI_DISCLOSURE_VERSION } from '../src/ai-disclosure.ts';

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
    expect(sent).toContain('as your bank wrote it');
    expect(sent).toContain('names of your spending categories');
    expect(sent).toContain('what you write, including any names in it');
    expect(sent).toContain('names of your people');
  });

  it('says what never is: numbers, balances, bank messages, who you are, unrelated payments', () => {
    const never = AI_DISCLOSURE.neverSent.join(' ');
    for (const phrase of [
      'account or card numbers',
      'balances',
      'text of your bank messages',
      'reference and phone numbers',
      'name, email address',
      'nothing to do with the question',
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
