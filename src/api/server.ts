// Process entry point (A3, C3): load config once, build the app, listen, run the 30 s expiry
// sweep (immediate startup sweep + interval, .unref()-ed), handle SIGINT/SIGTERM and clear the
// timer on shutdown. Importing this module in tests never starts a server; only a direct run does.
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import { loadConfig, type Config } from './config';
import { createApp, getAppDb } from './app';
import { runSweep } from './modules/expiry/sweep';
import { logger as defaultLogger, type Logger } from './lib/logger';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SHUTDOWN_GRACE_MS = 5_000;
const SWEEP_INTERVAL_MS = 30_000;

export interface StartServerOptions {
  logger?: Logger;
}

export function startServer(cfg: Config = loadConfig(), options: StartServerOptions = {}): Server {
  const log = options.logger ?? defaultLogger;
  // One shared handle: createApp and the sweep timer operate on the same connection.
  const db = getAppDb(cfg.databasePath);
  const app = createApp(cfg, { db, logger: log });

  // Sweep: timeout-card attempts + due holds + retention purge. Errors are logged, never thrown.
  // Only counts are logged (no PII).
  const sweep = (): void => {
    try {
      const counts = runSweep(db, cfg, Date.now());
      log.info('expiry sweep', { ...counts });
    } catch (error) {
      log.error('expiry sweep failed', { error });
    }
  };
  sweep();
  const sweepTimer = setInterval(sweep, SWEEP_INTERVAL_MS);
  sweepTimer.unref();

  const server = app.listen(cfg.port, () => {
    log.info('API server listening', { port: cfg.port, env: cfg.nodeEnv, trustProxy: cfg.trustProxy });
  });

  server.on('error', (error) => {
    log.error('server error', { error, port: cfg.port });
    process.exitCode = 1;
  });

  let closing = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (closing) process.exit(1);
    closing = true;
    clearInterval(sweepTimer);
    log.info('shutting down', { signal });
    const force = setTimeout(() => {
      log.warn('forced shutdown after timeout', { signal });
      server.closeAllConnections();
      process.exit(1);
    }, SHUTDOWN_GRACE_MS);
    force.unref();
    server.close((error) => {
      clearTimeout(force);
      if (error) {
        log.error('error during shutdown', { error, signal });
        process.exit(1);
      }
      log.info('server closed', { signal });
      process.exit(0);
    });
    server.closeIdleConnections();
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return server;
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const a = resolve(entry);
  const b = resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectRun()) {
  try {
    process.loadEnvFile(resolve(REPO_ROOT, '.env'));
  } catch {
    // No .env file: use the process environment only.
  }
  try {
    startServer(loadConfig());
  } catch (error) {
    defaultLogger.error('failed to start server', { error });
    process.exit(1);
  }
}
