#!/usr/bin/env node
// Long-running production server for Lighthouse CI's `startServerCommand` (lighthouserc.json).
//
//   node scripts/perf/serve-prod.mjs [--port 4173] [--database-path <file>]
//
// Seeds a temp SQLite database (db/seed.ts: admin + demo student + three published demo events)
// and serves the built SPA from src/web/dist through the real API server with NODE_ENV=production.
// Prints a line containing PERF_SERVER_READY once GET /api/health returns 200, then stays up until
// SIGINT/SIGTERM; on shutdown it stops the API server and deletes the temp database files.
//
// NOTE: `npm run perf:lighthouse` (scripts/perf/lighthouse.mjs) is the verified runner: it starts
// the same temp server on a free port, reads the event id from the database and cleans up. This
// wrapper exists so `npx @lhci/cli autorun` can use lighthouserc.json as-is; @lhci/cli is not a
// dependency of this repo. If a supervisor force-kills this process (no SIGTERM, e.g. on Windows),
// the temp database stays in the OS temp dir as campus-event-perf-lhci-<pid>.db.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  generateSeedCredentials,
  removeTempDatabase,
  seedTempDatabase,
  spawnProdServer,
  stopServer,
  waitForHealth,
} from './server.mjs';

function parseArgs(argv) {
  const args = { port: 4173, databasePath: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port') args.port = Number(argv[++i]);
    else if (arg.startsWith('--port=')) args.port = Number(arg.slice('--port='.length));
    else if (arg === '--database-path') args.databasePath = argv[++i];
    else if (arg.startsWith('--database-path=')) args.databasePath = arg.slice('--database-path='.length);
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!Number.isInteger(args.port) || args.port < 1 || args.port > 65535) throw new Error('invalid --port');
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const port = args.port;
  let server = null;
  let databasePath = args.databasePath;
  let cleanedUp = false;
  const cleanup = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    await stopServer(server);
    if (databasePath) removeTempDatabase(databasePath);
  };
  const shutdown = () => {
    cleanup().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  process.once('exit', () => {
    if (!cleanedUp && databasePath) removeTempDatabase(databasePath);
  });

  try {
    if (!databasePath) {
      databasePath = join(tmpdir(), `campus-event-perf-lhci-${process.pid}.db`);
      removeTempDatabase(databasePath);
    }
    const credentials = generateSeedCredentials();
    seedTempDatabase({ databasePath, adminEmail: credentials.email, adminPassword: credentials.password });
    server = spawnProdServer({
      port,
      databasePath,
      env: { IP_MAX_AUTH_PER_WINDOW: '100000', HOLD_LIMIT: '100' },
    });
    server.child.stdout.on('data', (chunk) => process.stdout.write(chunk));
    server.child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    const baseUrl = `http://localhost:${port}`;
    await waitForHealth(baseUrl, server);
    console.log(`PERF_SERVER_READY ${baseUrl} (NODE_ENV=production, temp db ${databasePath})`);
  } catch (error) {
    console.error(`serve-prod: ${error instanceof Error ? error.message : String(error)}`);
    await cleanup();
    process.exit(1);
  }
}

main();
