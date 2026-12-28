// Playwright global setup: build the web bundle once, seed two temp SQLite databases and start
// two production servers (default profile + short-timeout profile) that serve the SPA.
// Admin credentials are generated at runtime and kept only in the OS temp state file.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runWebBuild } from '../../scripts/perf/check-size.mjs';
import {
  generateSeedCredentials,
  removeTempDatabase,
  seedTempDatabase,
  spawnProdServer,
  stopServer,
  waitForHealth,
} from '../../scripts/perf/server.mjs';
import {
  DEFAULT_BASE_URL,
  DEFAULT_PORT,
  SHORT_BASE_URL,
  SHORT_PORT,
  STATE_DIR,
  STATE_FILE,
  readStateOrNull,
  type E2eState,
} from './support/state';

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const WEB_DIST_INDEX = join(REPO_ROOT, 'src', 'web', 'dist', 'index.html');

// Both profiles raise auth/hold limits so many parallel-ish test users never hit rate limits.
const COMMON_ENV = {
  IP_MAX_AUTH_PER_WINDOW: '100000',
  HOLD_LIMIT: '100',
};
const DEFAULT_ENV = {
  ...COMMON_ENV,
  HOLD_TTL_SECONDS: '600',
  PAYMENT_TIMEOUT_SECONDS: '120',
};
const SHORT_ENV = {
  ...COMMON_ENV,
  HOLD_TTL_SECONDS: '5',
  PAYMENT_TIMEOUT_SECONDS: '1',
};

const delay = (ms: number): Promise<void> => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

function killPid(pid: number | null | undefined): void {
  if (!pid) return;
  try {
    process.kill(pid);
  } catch {
    // Already gone.
  }
}

async function isPortListening(port: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  try {
    const response = await fetch(`http://localhost:${port}/api/health`, { signal: controller.signal });
    await response.text().catch(() => undefined);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function waitForPortFree(port: number, timeoutMs = 6000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isPortListening(port))) return;
    await delay(150);
  }
  throw new Error(`port ${port} is still in use after ${timeoutMs} ms`);
}

export default async function globalSetup(): Promise<void> {
  // 1. Clean up a previous interrupted run (stale servers, temp DBs, state file).
  const previous = readStateOrNull();
  if (previous) {
    killPid(previous.pids.default);
    killPid(previous.pids.short);
    await waitForPortFree(DEFAULT_PORT).catch(() => undefined);
    await waitForPortFree(SHORT_PORT).catch(() => undefined);
    removeTempDatabase(previous.defaultDatabasePath);
    removeTempDatabase(previous.shortDatabasePath);
    rmSync(STATE_FILE, { force: true });
  }

  for (const port of [DEFAULT_PORT, SHORT_PORT]) {
    if (await isPortListening(port)) {
      throw new Error(
        `E2E port ${port} is already in use by another process. Stop it or set E2E_DEFAULT_PORT / E2E_SHORT_PORT.`,
      );
    }
  }

  // 2. Build the SPA once (production API serves src/web/dist).
  const skipBuild = process.env.E2E_SKIP_BUILD === '1' && existsSync(WEB_DIST_INDEX);
  if (!skipBuild) {
    let ok = runWebBuild(REPO_ROOT);
    if (!ok) {
      console.warn('[e2e] web build failed; retrying once after 60 s (a concurrent edit may be in flight)');
      await delay(60_000);
      ok = runWebBuild(REPO_ROOT);
    }
    if (!ok) throw new Error('[e2e] web build failed twice; aborting E2E setup');
  }

  // 3. Seed both temp databases with runtime-generated admin credentials.
  mkdirSync(STATE_DIR, { recursive: true });
  const defaultDatabasePath = join(STATE_DIR, 'default.sqlite');
  const shortDatabasePath = join(STATE_DIR, 'short.sqlite');
  removeTempDatabase(defaultDatabasePath);
  removeTempDatabase(shortDatabasePath);

  const credentials = generateSeedCredentials();
  seedTempDatabase({
    databasePath: defaultDatabasePath,
    adminEmail: credentials.email,
    adminPassword: credentials.password,
  });
  seedTempDatabase({
    databasePath: shortDatabasePath,
    adminEmail: credentials.email,
    adminPassword: credentials.password,
  });

  // 4. Start both production servers and wait for health.
  const defaultServer = spawnProdServer({
    port: DEFAULT_PORT,
    databasePath: defaultDatabasePath,
    env: DEFAULT_ENV,
  });
  let shortServer: ReturnType<typeof spawnProdServer> | null = null;
  try {
    await waitForHealth(DEFAULT_BASE_URL, defaultServer);
    shortServer = spawnProdServer({
      port: SHORT_PORT,
      databasePath: shortDatabasePath,
      env: SHORT_ENV,
    });
    await waitForHealth(SHORT_BASE_URL, shortServer);
  } catch (error) {
    if (shortServer) await stopServer(shortServer).catch(() => undefined);
    await stopServer(defaultServer).catch(() => undefined);
    removeTempDatabase(defaultDatabasePath);
    removeTempDatabase(shortDatabasePath);
    throw error;
  }

  const state: E2eState = {
    startedAt: new Date().toISOString(),
    defaultBaseUrl: DEFAULT_BASE_URL,
    shortBaseUrl: SHORT_BASE_URL,
    defaultDatabasePath,
    shortDatabasePath,
    adminEmail: credentials.email,
    adminPassword: credentials.password,
    pids: { default: defaultServer.child.pid ?? null, short: shortServer.child.pid ?? null },
  };
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(
    `[e2e] servers healthy: default=${DEFAULT_BASE_URL} short=${SHORT_BASE_URL} (build ${skipBuild ? 'reused' : 'fresh'})`,
  );
}
