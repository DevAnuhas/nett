// oxlint-disable-next-line import/no-nodejs-modules -- reads the real content folder
import { readdir, readFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getPost, hasPublishedPosts, listPosts, postDate } from './posts';
import type { BlogSource } from './posts';

function post(title: string, date: string, draft = false): string {
  return `---\ntitle: ${title}\ndate: ${date}\nsummary: About ${title}.\n${draft ? 'draft: true\n' : ''}---\n\nBody of ${title}.\n`;
}

function source(files: Readonly<Record<string, string>>): BlogSource {
  return {
    list: async () => Object.keys(files),
    read: async (name) => files[name] ?? '',
  };
}

const FILES = {
  'older.mdx': post('Older', '2026-11-01'),
  'newest.mdx': post('Newest', '2026-12-09'),
  'in-progress.mdx': post('In progress', '2026-12-10', true),
  'same-day-b.mdx': post('Same day B', '2026-11-20'),
  'same-day-a.mdx': post('Same day A', '2026-11-20'),
  'notes.txt': 'not a post',
  '.DS_Store': '',
};

const LIVE = { includeDrafts: false } as const;
const DEV = { includeDrafts: true } as const;

async function slugs(options: { includeDrafts: boolean }): Promise<string[]> {
  const posts = await listPosts(source(FILES), options);
  return posts.map((entry) => entry.slug);
}

describe('listPosts', () => {
  it('lists published posts newest first, and same-day posts by address', async () => {
    await expect(slugs(LIVE)).resolves.toStrictEqual(['newest', 'same-day-a', 'same-day-b', 'older']);
  });

  it('never lists a draft on the live website', async () => {
    await expect(slugs(LIVE)).resolves.not.toContain('in-progress');
  });

  it('lists drafts too while someone is working with next dev', async () => {
    await expect(slugs(DEV)).resolves.toStrictEqual([
      'in-progress',
      'newest',
      'same-day-a',
      'same-day-b',
      'older',
    ]);
  });

  it('reads only .mdx files', async () => {
    await expect(slugs(DEV)).resolves.not.toContain('notes');
  });

  it('is empty when there are no posts', async () => {
    await expect(listPosts(source({}), LIVE)).resolves.toStrictEqual([]);
  });

  it('carries each post’s fields and its address', async () => {
    const [newest] = await listPosts(source(FILES), LIVE);
    expect(newest).toStrictEqual({
      slug: 'newest',
      title: 'Newest',
      date: '2026-12-09',
      summary: 'About Newest.',
      author: null,
      draft: false,
      body: '\nBody of Newest.\n',
    });
  });

  it.each(['Bad Name.mdx', 'UPPER.mdx', 'under_score.mdx', '-lead.mdx', 'trail-.mdx', 'double--dash.mdx'])(
    'refuses %j: a post’s file name is its address',
    async (name) => {
      await expect(listPosts(source({ [name]: post('X', '2026-12-01') }), LIVE)).rejects.toThrow(
        `${name}: a post's file name must be lowercase words joined by single hyphens`,
      );
    },
  );

  it('fails loudly on a post with broken frontmatter, even a draft', async () => {
    await expect(listPosts(source({ 'broken.mdx': '# no frontmatter\n' }), LIVE)).rejects.toThrow(
      'broken.mdx: must start with a --- line',
    );
  });
});

describe('getPost', () => {
  it('finds a published post by its address', async () => {
    await expect(getPost(source(FILES), 'older', LIVE)).resolves.toMatchObject({
      slug: 'older',
      title: 'Older',
    });
  });

  it('answers a draft’s address with nothing on the live website', async () => {
    await expect(getPost(source(FILES), 'in-progress', LIVE)).resolves.toBeNull();
  });

  it('shows a draft while someone is working with next dev', async () => {
    await expect(getPost(source(FILES), 'in-progress', DEV)).resolves.toMatchObject({ draft: true });
  });

  it.each(['missing', '', '../posts', 'older/../newest', 'older.mdx', 'Older', '%2e%2e', 'notes'])(
    'answers %j with nothing',
    async (slug) => {
      await expect(getPost(source(FILES), slug, DEV)).resolves.toBeNull();
    },
  );

  it('never reads a file for an address that is not a post’s', async () => {
    const reads: string[] = [];
    const spying: BlogSource = {
      list: async () => ['older.mdx'],
      read: async (name) => {
        reads.push(name);
        return post('Older', '2026-11-01');
      },
    };
    await getPost(spying, '../../etc/passwd', DEV);
    expect(reads).toStrictEqual(['older.mdx']);
  });
});

describe('hasPublishedPosts', () => {
  it('is true once a post is published', async () => {
    await expect(hasPublishedPosts(source(FILES))).resolves.toBe(true);
  });

  it('is false while there are only drafts, or nothing at all', async () => {
    await expect(hasPublishedPosts(source({ 'draft.mdx': post('Draft', '2026-12-10', true) }))).resolves.toBe(
      false,
    );
    await expect(hasPublishedPosts(source({}))).resolves.toBe(false);
  });

  it('is false, not an error, when a post is broken: one bad file never takes every page down', async () => {
    await expect(hasPublishedPosts(source({ 'broken.mdx': '# no frontmatter' }))).resolves.toBe(false);
  });

  it('is false, not an error, when the posts cannot be read at all', async () => {
    const unreadable: BlogSource = {
      list: async () => {
        throw new Error('ENOENT');
      },
      read: async () => '',
    };
    await expect(hasPublishedPosts(unreadable)).resolves.toBe(false);
  });
});

describe('postDate', () => {
  it('writes the day as a reader in Sri Lanka writes it', () => {
    expect([postDate('2026-12-10'), postDate('2026-01-01')]).toStrictEqual([
      '10 December 2026',
      '1 January 2026',
    ]);
  });
});

describe('the posts in content/blog', () => {
  // Vitest runs from the repo root, so the folder is named from this file instead of the working directory.
  const dir = decodeURIComponent(new URL('../../../content/blog', import.meta.url).pathname);
  const real: BlogSource = {
    list: async () => readdir(dir),
    read: async (name) => readFile(path.join(dir, name), 'utf8'),
  };

  it('has nothing published yet: the blog ships empty until the owner approves a post', async () => {
    await expect(listPosts(real, LIVE)).resolves.toStrictEqual([]);
  });

  it('has one example, a draft', async () => {
    const drafts = await listPosts(real, DEV);
    expect(drafts.map(({ slug, draft }) => ({ slug, draft }))).toStrictEqual([
      { slug: 'example-draft', draft: true },
    ]);
  });

  it('answers the example’s address with nothing on the live website', async () => {
    await expect(getPost(real, 'example-draft', LIVE)).resolves.toBeNull();
  });
});
