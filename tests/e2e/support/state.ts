// Shared paths and runtime state between Playwright global setup, global teardown and workers.
// The state file lives in the OS temp directory so admin credentials never touch the repo.
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const STATE_DIR = join(tmpdir(), 'campus-event-e2e');
export const STATE_FILE = join(STATE_DIR, 'state.json');

/** Fixed ports so `use.baseURL` is known at config load time (override via env when needed). */
export const DEFAULT_PORT = Number(process.env.E2E_DEFAULT_PORT ?? 4311);
export const SHORT_PORT = Number(process.env.E2E_SHORT_PORT ?? 4312);
export const DEFAULT_BASE_URL = `http://localhost:${DEFAULT_PORT}`;
export const SHORT_BASE_URL = `http://localhost:${SHORT_PORT}`;

export interface E2eState {
  startedAt: string;
  defaultBaseUrl: string;
  shortBaseUrl: string;
  defaultDatabasePath: string;
  shortDatabasePath: string;
  adminEmail: string;
  adminPassword: string;
  pids: { default: number | null; short: number | null };
}

export function readState(): E2eState {
  if (!existsSync(STATE_FILE)) {
    throw new Error(
      `E2E state file missing (${STATE_FILE}). Run "npx playwright test" so global setup can start the servers.`,
    );
  }
  return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as E2eState;
}

export function readStateOrNull(): E2eState | null {
  if (!existsSync(STATE_FILE)) return null;
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as E2eState;
  } catch {
    return null;
  }
}
