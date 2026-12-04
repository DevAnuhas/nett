/**
 * Reading and writing packages/app-api/fixtures (the contract fixtures; the Swift tests read the
 * same files). The only file IO in the app API tests.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- the fixtures are files in the repo
import { readFile, writeFile } from 'node:fs/promises';
import type { Fixture } from './contract-kit.ts';

const DIR = new URL('../../fixtures/', import.meta.url);

/** Fixture names in the order their steps run (state carries over between steps). */
export interface FixtureIndex {
  order: string[];
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export async function readFixture(name: string): Promise<Fixture> {
  const parsed: unknown = JSON.parse(await readFile(new URL(`${name}.json`, DIR), 'utf8'));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fixtures are written by writeFixture
  return parsed as Fixture;
}

export async function readIndex(): Promise<FixtureIndex> {
  const parsed: unknown = JSON.parse(await readFile(new URL('index.json', DIR), 'utf8'));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the index is written by writeIndex
  return parsed as FixtureIndex;
}

export async function writeFixture(name: string, fixture: Fixture): Promise<void> {
  await writeFile(new URL(`${name}.json`, DIR), json(fixture));
}

export async function writeIndex(index: FixtureIndex): Promise<void> {
  await writeFile(new URL('index.json', DIR), json(index));
}
