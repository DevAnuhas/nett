import { afterAll } from 'vitest';
import { registerBlobStore } from '../../src/db.ts';
import { closeTestSql } from './helpers.ts';
import { MemoryBlobStore } from './memory-blobs.ts';

registerBlobStore(new MemoryBlobStore());

afterAll(async () => {
  await closeTestSql();
});
