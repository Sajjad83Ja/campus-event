// Shared helpers for the C2 perf scripts (Lighthouse + latency): a throwaway production server
// on a free localhost port with a temp seeded SQLite database, and cleanup afterwards.
//
// Nothing here prints credentials. The temp admin email/password are generated at runtime
// only so db/seed.ts accepts the seed run; they are never logged or written to reports.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TSX_CLI = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
export const API_TSCONFIG = join(REPO_ROOT, 'src', 'api', 'tsconfig.json');
export const WEB_DIST_DIR = join(REPO_ROOT, 'src', 'web', 'dist');

/** Returns a currently free TCP port on 127.0.0.1. */
export function findFreePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => (port > 0 ? resolvePort(port) : reject(new Error('could not allocate a free port'))));
    });
  });
}

/** Runtime-only seed credentials (never printed or persisted in reports). */
export function generateSeedCredentials() {
  const suffix = randomBytes(6).toString('hex');
  // 8-128 chars, at least one letter and one digit, not a known placeholder.
  const password = `Pf${randomBytes(18).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x')}9`;
  return { email: `perf-admin-${suffix}@perf.local`, password };
}

/** Removes the temp SQLite database and any WAL/SHM/journal side files (specific files only). */
export function removeTempDatabase(databasePath) {
  for (const file of [databasePath, `${databasePath}-wal`, `${databasePath}-shm`, `${databasePath}-journal`]) {
    rmSync(file, { force: true });
  }
}

function childEnv(extra) {
  return {
    ...process.env,
    // Never let an ambient .env-style value leak into the temp run.
    ADMIN_EMAIL: undefined,
    ADMIN_PASSWORD: undefined,
    DATABASE_PATH: undefined,
    SEED_DEMO: undefined,
    TSX_TSCONFIG_PATH: API_TSCONFIG,
    ...extra,
  };
}

/**
 * Seeds the temp database with db/seed.ts (admin + local-dev demo student and three published
 * demo events). NODE_ENV=development so the demo data is created even though the server that
 * reads the database later runs with NODE_ENV=production.
 */
export function seedTempDatabase({ databasePath, adminEmail, adminPassword }) {
  const result = spawnSync(
    process.execPath,
    [TSX_CLI, '--tsconfig', API_TSCONFIG, 'db/seed.ts'],
    {
      cwd: REPO_ROOT,
      env: childEnv({
        NODE_ENV: 'development',
        DATABASE_PATH: databasePath,
        ADMIN_EMAIL: adminEmail,
        ADMIN_PASSWORD: adminPassword,
      }),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 120_000,
    },
  );
  if (result.error) throw new Error(`seed failed to start: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().slice(-2000);
    throw new Error(`seed exited with code ${result.status}: ${detail}`);
  }
}

/** Spawns src/api/server.ts (via tsx) with NODE_ENV=production serving src/web/dist. */
export function spawnProdServer({ port, databasePath, env = {} }) {
  const logs = [];
  const pushLog = (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.trim() === '') continue;
      logs.push(line);
      if (logs.length > 60) logs.shift();
    }
  };
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/api/server.ts'], {
    cwd: REPO_ROOT,
    env: childEnv({
      NODE_ENV: 'production',
      PORT: String(port),
      DATABASE_PATH: databasePath,
      APP_ORIGIN: `http://localhost:${port}`,
      ...env,
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', pushLog);
  child.stderr.on('data', pushLog);
  const exited = new Promise((resolveExit) => {
    child.once('exit', (code, signal) => resolveExit({ code, signal }));
    child.once('error', (error) => resolveExit({ code: -1, signal: null, error }));
  });
  return { child, exited, logs };
}

/** Polls GET /api/health until it returns 200 {status:'ok'} or the timeout/child exit hits. */
export async function waitForHealth(baseUrl, server, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response yet';
  while (Date.now() < deadline) {
    if (server.child.exitCode !== null) {
      throw new Error(`server exited early (code ${server.child.exitCode}):\n${server.logs.join('\n')}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) {
        const body = await response.json();
        if (body && body.status === 'ok') return;
        lastError = `unexpected health body: ${JSON.stringify(body)}`;
      } else {
        lastError = `HTTP ${response.status}`;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`server did not become healthy within ${timeoutMs} ms (${lastError}):\n${server.logs.join('\n')}`);
}

/** Stops the server child and waits for it to exit (kills hard after 5 s). */
export async function stopServer(server) {
  if (!server || server.child.exitCode !== null) return;
  server.child.kill();
  const timedOut = await Promise.race([
    server.exited.then(() => false),
    new Promise((r) => setTimeout(() => r(true), 5000)),
  ]);
  if (timedOut && server.child.exitCode === null) {
    server.child.kill('SIGKILL');
    await Promise.race([server.exited, new Promise((r) => setTimeout(r, 2000))]);
  }
}

/**
 * Runs `fn({ baseUrl, port, databasePath })` against a seeded production server on a temp
 * port/temp database, then always stops the server and deletes the temp database files.
 */
export async function withTempServer(options, fn) {
  const { build = false, env = {}, log = () => {} } = options ?? {};
  if (build) {
    const { runWebBuild } = await import('./check-size.mjs');
    if (!runWebBuild(REPO_ROOT)) throw new Error('web build failed');
  }
  if (!existsSync(join(WEB_DIST_DIR, 'index.html'))) {
    throw new Error('src/web/dist/index.html is missing — run the web build first (npm run size or --build)');
  }
  const port = await findFreePort();
  const databasePath = join(tmpdir(), `campus-event-perf-${process.pid}-${randomBytes(4).toString('hex')}.db`);
  const baseUrl = `http://localhost:${port}`;
  let server = null;
  try {
    const credentials = generateSeedCredentials();
    seedTempDatabase({ databasePath, adminEmail: credentials.email, adminPassword: credentials.password });
    log(`temp db seeded: ${databasePath}`);
    server = spawnProdServer({ port, databasePath, env });
    await waitForHealth(baseUrl, server);
    log(`prod server ready: ${baseUrl} (NODE_ENV=production)`);
    return await fn({ baseUrl, port, databasePath, server });
  } finally {
    await stopServer(server);
    removeTempDatabase(databasePath);
  }
}

/** First published seeded event (ordered by start_at) from the temp database. */
export function readPublishedEventId(databasePath) {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const row = db
      .prepare("SELECT id FROM events WHERE status = 'published' ORDER BY start_at ASC, id ASC LIMIT 1")
      .get();
    if (!row || typeof row.id !== 'string') throw new Error('no published event found in the temp database');
    return row.id;
  } finally {
    db.close();
  }
}

/** sha256 hex of a raw session token — the sessions.id stored by the API. */
export function sessionIdForToken(rawToken) {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/**
 * Inserts synthetic users + sessions + published events/seats for the latency write benchmark
 * (direct SQL; the same tables the API writes). Returns the fixture handles the script needs.
 * Only touches the throwaway temp database.
 */
export function insertLatencyFixtures(databasePath, { users, events, seatsPerEvent, priceToman = 120_000 }) {
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA busy_timeout = 5000');
  const now = new Date();
  const nowIso = now.toISOString();
  const startIso = new Date(now.getTime() + 10 * 24 * 3600 * 1000).toISOString();
  const endIso = new Date(now.getTime() + 10 * 24 * 3600 * 1000 + 3 * 3600 * 1000).toISOString();
  const expiresIso = new Date(now.getTime() + 12 * 3600 * 1000).toISOString();
  // Placeholder hash: fixture users never log in (sessions are inserted directly).
  const placeholderHash = `$2b$12$${'x'.repeat(53)}`;
  const rows = 25;
  const seatsPerRow = seatsPerEvent / rows;
  if (!Number.isInteger(seatsPerRow) || seatsPerRow < 1 || rows * seatsPerRow > 500) {
    throw new Error('seatsPerEvent must divide into 25 rows of at most 500 seats total');
  }

  const fixtureUsers = [];
  const fixtureEvents = [];

  db.exec('BEGIN IMMEDIATE');
  try {
    const insertUser = db.prepare(
      'INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insertSession = db.prepare(
      'INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (let i = 0; i < users; i += 1) {
      const id = randomUUID();
      const token = randomBytes(32).toString('hex');
      insertUser.run(id, `Perf User ${String(i + 1).padStart(3, '0')}`, `perf-fixture-${String(i + 1).padStart(3, '0')}@perf.local`, placeholderHash, 'student', nowIso);
      insertSession.run(sessionIdForToken(token), id, nowIso, nowIso, expiresIso);
      fixtureUsers.push({ id, token });
    }

    const insertEvent = db.prepare(
      `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'published', ?, ?, ?, ?)`,
    );
    const insertSeat = db.prepare(
      'INSERT INTO seats (id, event_id, row_label, seat_number, label, status) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (let e = 0; e < events; e += 1) {
      const id = randomUUID();
      insertEvent.run(
        id,
        `Perf benchmark event ${e + 1}`,
        'Synthetic published event created by scripts/perf/latency.ts for the C2 latency benchmark.',
        'Perf Hall',
        startIso,
        endIso,
        priceToman,
        rows,
        seatsPerRow,
        nowIso,
        nowIso,
      );
      const seatIds = [];
      for (let r = 0; r < rows; r += 1) {
        const rowLabel = String.fromCharCode(65 + r);
        for (let n = 1; n <= seatsPerRow; n += 1) {
          const seatId = randomUUID();
          insertSeat.run(seatId, id, rowLabel, n, `${rowLabel}-${n}`, 'available');
          seatIds.push(seatId);
        }
      }
      fixtureEvents.push({ id, seatIds, priceToman });
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    db.close();
  }
  return { users: fixtureUsers, events: fixtureEvents };
}
