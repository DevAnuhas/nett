// oxlint-disable-next-line import/no-nodejs-modules -- reads the app's own sources; tests run in Node
import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { isDevelopment } from './env';

const SRC = new URL('./', import.meta.url);

/** Every source file of the website that is not a test, with its text. */
async function sources(): Promise<{ file: string; text: string }[]> {
  const names = await readdir(SRC, { recursive: true });
  const files = names.filter((name) => /\.(?:ts|tsx)$/u.test(name) && !/\.test\.tsx?$/u.test(name));
  return Promise.all(files.map(async (file) => ({ file, text: await readFile(new URL(file, SRC), 'utf8') })));
}

describe('isDevelopment', () => {
  it('is true only under next dev', () => {
    expect([
      isDevelopment({ NODE_ENV: 'development' }),
      isDevelopment({ NODE_ENV: 'production' }),
      isDevelopment({ NODE_ENV: 'test' }),
      isDevelopment({}),
    ]).toStrictEqual([true, false, false, false]);
  });
});

describe('the website’s environment', () => {
  it('is read in env.ts and nowhere else', async () => {
    const all = await sources();
    const readers = all.filter(({ text }) => /process\.env|import\.meta\.env/u.test(text));
    expect(readers.map(({ file }) => file)).toStrictEqual(['env.ts']);
  });

  it('holds no key, no secret and no address of a database', async () => {
    const env = await readFile(new URL('env.ts', SRC), 'utf8');
    const names = [...env.matchAll(/source\.(?<name>[A-Z][A-Z0-9_]*)/gu)].map((match) => match.groups?.name);
    expect(names).toStrictEqual(['NODE_ENV']);
  });
});
