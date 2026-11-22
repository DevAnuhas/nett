/** Per-test users: each journey gets fresh users and deletes them afterwards (never shared state). */
import { test as base } from '@playwright/test';
import { createUser, deleteUser } from './admin.ts';
import type { E2eUser } from './admin.ts';

export const test = base.extend<{ makeUser: (label: string) => Promise<E2eUser> }>({
  makeUser: async ({}, use) => {
    const created: E2eUser[] = [];
    await use(async (label) => {
      const user = await createUser(label);
      created.push(user);
      return user;
    });
    await Promise.all(created.map(async (u) => deleteUser(u)));
  },
});

export { expect } from '@playwright/test';
