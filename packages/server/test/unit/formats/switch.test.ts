/**
 * The learning switch (docs/learned-formats.md §2.5, D-131): off, and tied to the disclosure, so
 * no file or message text can reach the model before the owner approves new words.
 */
import { describe, expect, it } from 'vitest';
import { AI_DISCLOSURE, AI_DISCLOSURE_FORMATS_DRAFT } from '@nett/core/ai-disclosure.ts';
import type { AiDisclosure } from '@nett/core/ai-disclosure.ts';
import { openAiPorts } from '../../../src/ai/openai.ts';
import { FORMAT_LEARNING, formatLearningOn } from '../../../src/formats/config.ts';

function approved(version: string): AiDisclosure {
  return { ...AI_DISCLOSURE_FORMATS_DRAFT, version, approved: true };
}

describe('formatLearningOn', () => {
  it('is off as shipped', () => {
    expect(FORMAT_LEARNING.enabled).toBe(false);
    expect(formatLearningOn()).toBe(false);
  });

  it('stays off when only the switch is flipped: the approved disclosure does not cover learning', () => {
    const on = { ...FORMAT_LEARNING, enabled: true };
    expect(formatLearningOn(on, AI_DISCLOSURE)).toBe(false);
    expect(formatLearningOn(on, AI_DISCLOSURE_FORMATS_DRAFT)).toBe(false);
  });

  it('turns on only with the switch and an approved disclosure at least the learned-formats version', () => {
    const on = { ...FORMAT_LEARNING, enabled: true };
    expect(formatLearningOn(on, approved(FORMAT_LEARNING.disclosureVersion))).toBe(true);
    expect(formatLearningOn(on, approved('2027-01-15'))).toBe(true);
    expect(formatLearningOn(FORMAT_LEARNING, approved(FORMAT_LEARNING.disclosureVersion))).toBe(false);
    expect(formatLearningOn(on, approved(`${FORMAT_LEARNING.disclosureVersion}-draft`))).toBe(false);
  });

  it('stays off for the learned-formats version until it is approved', () => {
    const on = { ...FORMAT_LEARNING, enabled: true };
    const unapproved: AiDisclosure = {
      ...AI_DISCLOSURE_FORMATS_DRAFT,
      version: FORMAT_LEARNING.disclosureVersion,
    };
    expect(formatLearningOn(on, unapproved)).toBe(false);
  });

  it('stays off for a later approved disclosure that no longer says it covers learning', () => {
    const on = { ...FORMAT_LEARNING, enabled: true };
    const later: AiDisclosure = { ...AI_DISCLOSURE, version: '2027-02-01', approved: true };
    expect(formatLearningOn(on, later)).toBe(false);
  });

  it('cannot be switched on at run time', () => {
    expect(Object.isFrozen(FORMAT_LEARNING)).toBe(true);
  });

  it('names the version the draft becomes once approved', () => {
    expect(AI_DISCLOSURE_FORMATS_DRAFT.version).toBe(`${FORMAT_LEARNING.disclosureVersion}-draft`);
  });
});

describe('openAiPorts while learning is off', () => {
  it('hands out no learning port, even with a key', () => {
    const ports = openAiPorts('test-placeholder-key');
    expect(ports?.formats).toBeUndefined();
  });
});
