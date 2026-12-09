import { describe, expect, it } from 'vitest';
import { parsePost } from './frontmatter';

const GOOD = `---
title: How Nett checks a balance
date: 2026-12-10
summary: What "verified to the cent" means, line by line.
draft: true
---

# Heading

Body text.
`;

function withFrontmatter(lines: string[]): string {
  return ['---', ...lines, '---', '', 'Body.'].join('\n');
}

const TITLE = 'title: A title';
const DATE = 'date: 2026-12-10';
const SUMMARY = 'summary: A summary.';
const BASE = [TITLE, DATE, SUMMARY];

describe('parsePost', () => {
  it('reads the four fields and leaves the body as written', () => {
    expect(parsePost(GOOD, 'a-post.mdx')).toStrictEqual({
      frontmatter: {
        title: 'How Nett checks a balance',
        date: '2026-12-10',
        summary: 'What "verified to the cent" means, line by line.',
        author: null,
        draft: true,
      },
      body: '\n# Heading\n\nBody text.\n',
    });
  });

  it('publishes a post that does not say it is a draft', () => {
    expect(parsePost(withFrontmatter(BASE), 'a.mdx').frontmatter.draft).toBe(false);
  });

  it('reads the author when there is one', () => {
    expect(parsePost(withFrontmatter([...BASE, 'author: A. Writer']), 'a.mdx').frontmatter.author).toBe(
      'A. Writer',
    );
  });

  it('reads draft: false as published', () => {
    expect(parsePost(withFrontmatter([...BASE, 'draft: false']), 'a.mdx').frontmatter.draft).toBe(false);
  });

  it('takes a value in quotes, so a title can hold a colon', () => {
    const post = parsePost(
      withFrontmatter(['title: "Nett: every rupee"', "summary: 'One: two'", 'date: 2026-12-10']),
      'a.mdx',
    );
    expect([post.frontmatter.title, post.frontmatter.summary]).toStrictEqual([
      'Nett: every rupee',
      'One: two',
    ]);
  });

  it('keeps a colon inside a plain value', () => {
    expect(
      parsePost(withFrontmatter(['title: Nett: every rupee', ...BASE.slice(1)]), 'a.mdx').frontmatter.title,
    ).toBe('Nett: every rupee');
  });

  it('reads a file saved with Windows line endings', () => {
    expect(parsePost(GOOD.replaceAll('\n', '\r\n'), 'a.mdx').frontmatter.title).toBe(
      'How Nett checks a balance',
    );
  });

  it.each([
    ['no frontmatter at all', '# Just a heading\n', 'must start with a --- line'],
    ['frontmatter that never closes', '---\ntitle: A\n', 'has no closing --- line'],
    ['a line that is not key: value', withFrontmatter([...BASE, 'draft']), 'line 5: expected "key: value"'],
    ['a field it does not know', withFrontmatter([...BASE, 'tags: money']), 'line 5: unknown field "tags"'],
    ['an empty author', withFrontmatter([...BASE, 'author:']), 'line 5: "author" is empty'],
    ['a field given twice', withFrontmatter([...BASE, 'title: Again']), 'line 5: "title" is set twice'],
    ['no title', withFrontmatter(BASE.slice(1)), 'is missing "title"'],
    ['no date', withFrontmatter([TITLE, SUMMARY]), 'is missing "date"'],
    ['no summary', withFrontmatter(BASE.slice(0, 2)), 'is missing "summary"'],
    ['an empty title', withFrontmatter(['title:', ...BASE.slice(1)]), 'line 2: "title" is empty'],
    ['an empty quoted title', withFrontmatter(['title: ""', ...BASE.slice(1)]), 'line 2: "title" is empty'],
    [
      'a date in another shape',
      withFrontmatter([TITLE, 'date: 10 Dec 2026', SUMMARY]),
      'line 3: "date" must be YYYY-MM-DD',
    ],
    [
      'a day that does not exist',
      withFrontmatter([TITLE, 'date: 2026-02-30', SUMMARY]),
      'line 3: "date" is not a real day',
    ],
    [
      'a draft that is neither true nor false',
      withFrontmatter([...BASE, 'draft: yes']),
      'line 5: "draft" must be true or false',
    ],
    [
      'a quote that never closes',
      withFrontmatter(['title: "Open', ...BASE.slice(1)]),
      'line 2: "title" has an unclosed quote',
    ],
  ])('refuses %s, naming the file', (_case, source, message) => {
    expect(() => parsePost(source, 'broken.mdx')).toThrow(`broken.mdx: ${message}`);
  });

  it('never treats a later --- in the body as frontmatter', () => {
    const source = `${withFrontmatter(BASE)}\n\n---\n\ntitle: not frontmatter\n`;
    expect(parsePost(source, 'a.mdx').body).toBe('\nBody.\n\n---\n\ntitle: not frontmatter\n');
  });
});
