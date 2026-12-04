/** Per-test users: each journey gets fresh users and deletes them afterwards (never shared state). */
import { test as base } from '@playwright/test';
import { createUser, deleteUser, deleteUsersByEmail } from './admin.ts';
import type { E2eUser } from './admin.ts';

export const test = base.extend<{
  makeUser: (label: string) => Promise<E2eUser>;
  /** An address no account has yet; whatever signing up with it makes is deleted afterwards. */
  freshAddress: (label: string) => string;
}>({
  freshAddress: async ({}, use) => {
    const handed: string[] = [];
    await use((label) => {
      const email = `e2e-${label}-${crypto.randomUUID().slice(0, 8)}@nett.test`;
      handed.push(email);
      return email;
    });
    await Promise.all(handed.map(async (email) => deleteUsersByEmail(email)));
  },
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
