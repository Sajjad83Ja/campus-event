// Custom Playwright fixtures: shared runtime state (read from the temp state file written by
// global setup) and a ready-to-use admin session. Nothing here is persisted into the repo.
import { test as base, expect } from '@playwright/test';

import { readState, type E2eState } from './state';

export interface AdminCredentials {
  email: string;
  password: string;
}

interface E2eFixtures {
  state: E2eState;
  admin: AdminCredentials;
}

export const test = base.extend<E2eFixtures>({
  // eslint-disable-next-line no-empty-pattern
  state: async ({}, use) => {
    await use(readState());
  },
  admin: async ({ state }, use) => {
    await use({ email: state.adminEmail, password: state.adminPassword });
  },
});

export { expect };
