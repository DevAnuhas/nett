/**
 * Every migration has a version of its own. Supabase records a migration by the 14-digit prefix of
 * its file name (supabase_migrations.schema_migrations, whose primary key is the version), so two
 * files with one version make `supabase db push` and `db reset` fail on a duplicate key, and the
 * second file is never applied. CI applies the files with psql and would never notice.
 */
// The file names are all this reads: no runtime-agnostic way to list a directory.
// oxlint-disable-next-line import/no-nodejs-modules -- see above; tests run in Node
import { readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const MIGRATIONS = new URL('../../../../supabase/migrations/', import.meta.url);
const NAME = /^(?<version>\d{14})_[a-z0-9_]+\.sql$/u;

async function migrationFiles(): Promise<string[]> {
  const names = await readdir(MIGRATIONS);
  return names.filter((name) => name.endsWith('.sql'));
}

/** Versions that more than one file claims, with those files. */
function sharedVersions(names: readonly string[]): Record<string, string[]> {
  const byVersion = new Map<string, string[]>();
  for (const name of names) {
    const version = NAME.exec(name)?.groups?.version ?? name;
    byVersion.set(version, [...(byVersion.get(version) ?? []), name]);
  }
  return Object.fromEntries([...byVersion].filter(([, files]) => files.length > 1));
}

describe('supabase migrations', () => {
  it('are named <14-digit version>_<snake_case>.sql', async () => {
    const names = await migrationFiles();
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => !NAME.test(name))).toStrictEqual([]);
  });

  it('each have a version no other file uses', async () => {
    expect(sharedVersions(await migrationFiles())).toStrictEqual({});
  });

  it('reports two files that share a version', () => {
    expect(
      sharedVersions(['20261204100000_a.sql', '20261204100000_b.sql', '20261204100100_c.sql']),
    ).toStrictEqual({ '20261204100000': ['20261204100000_a.sql', '20261204100000_b.sql'] });
  });
});
