#!/usr/bin/env node
// Lighthouse mobile audit for the production build (C2; specs/001 NFR "Frontend performance").
//
//   npm run perf:lighthouse                 # from the repo root (builds web, then audits)
//   node scripts/perf/lighthouse.mjs [--no-build] [--chrome-path <path>]
//
// What it does:
//   1. Builds @campus-event/web (tsc --noEmit + vite build) unless --no-build.
//   2. Starts the real API server in production mode (NODE_ENV=production) on a free localhost
//      port with a temp SQLite database seeded by db/seed.ts, serving src/web/dist.
//   3. Runs Lighthouse (mobile preset, simulated throttling) against `/`, `/login`, `/register`
//      and the first published seeded event detail page (its id is read from the temp DB).
//   4. Compares with perf-budgets.json `lighthouse.thresholds` (Perf >= 90, A11y >= 95,
//      LCP <= 2500 ms, CLS <= 0.1), writes full JSON + HTML reports to reports/perf/lighthouse/
//      and a machine-readable summary.json. Exits 1 if any route misses a budget.
//
// Chrome: set CHROME_PATH or pass --chrome-path; otherwise the standard Windows Chrome/Edge
// install locations are tried, then chrome-launcher's own detection.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import lighthouse from 'lighthouse';
import * as chromeLauncher from 'chrome-launcher';
import { runWebBuild } from './check-size.mjs';
import { REPO_ROOT, readPublishedEventId, withTempServer } from './server.mjs';

const OUT_DIR = join(REPO_ROOT, 'reports', 'perf', 'lighthouse');
const SUMMARY_PATH = join(OUT_DIR, 'summary.json');
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];

function parseArgs(argv) {
  const args = { build: true, chromePath: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-build') args.build = false;
    else if (arg === '--chrome-path') args.chromePath = argv[++i];
    else if (arg.startsWith('--chrome-path=')) args.chromePath = arg.slice('--chrome-path='.length);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return args;
}

function resolveChromePath(explicit) {
  const candidates = [
    explicit,
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter((candidate) => typeof candidate === 'string' && candidate.trim() !== '');
  const found = candidates.find((candidate) => existsSync(candidate));
  return found; // undefined -> chrome-launcher auto-detection
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Failing accessibility audits: scored below 1 and not informational/not applicable/manual. */
function failingA11yAudits(lhr) {
  const category = lhr.categories?.accessibility;
  if (!category) return [];
  const ignored = new Set(['notApplicable', 'informative', 'manual']);
  const failing = [];
  for (const ref of category.auditRefs) {
    const audit = lhr.audits[ref.id];
    if (!audit) continue;
    if (audit.score === null || audit.score === 1) continue;
    if (ignored.has(audit.scoreDisplayMode)) continue;
    const items = Array.isArray(audit.details?.items) ? audit.details.items.length : 0;
    failing.push({ id: audit.id, title: audit.title, score: audit.score, items });
  }
  return failing;
}

function summarize(lhr, thresholds) {
  const scoreOf = (id) => {
    const score = lhr.categories?.[id]?.score;
    return typeof score === 'number' ? round(score * 100, 1) : null;
  };
  const numeric = (id) => {
    const value = lhr.audits?.[id]?.numericValue;
    return typeof value === 'number' ? value : null;
  };
  const performance = scoreOf('performance');
  const accessibility = scoreOf('accessibility');
  const lcpMs = numeric('largest-contentful-paint');
  const cls = numeric('cumulative-layout-shift');
  const checks = {
    performance: performance !== null && performance >= thresholds.performance,
    accessibility: accessibility !== null && accessibility >= thresholds.accessibility,
    largestContentfulPaint: lcpMs !== null && lcpMs <= thresholds.largestContentfulPaintMs,
    cumulativeLayoutShift: cls !== null && cls <= thresholds.cumulativeLayoutShift,
  };
  return {
    scores: {
      performance,
      accessibility,
      'best-practices': scoreOf('best-practices'),
      seo: scoreOf('seo'),
    },
    metrics: {
      lcpMs: lcpMs === null ? null : Math.round(lcpMs),
      cls: cls === null ? null : round(cls, 4),
      tbtMs: numeric('total-blocking-time') === null ? null : Math.round(numeric('total-blocking-time')),
      fcpMs: numeric('first-contentful-paint') === null ? null : Math.round(numeric('first-contentful-paint')),
      speedIndexMs: numeric('speed-index') === null ? null : Math.round(numeric('speed-index')),
    },
    checks,
    pass: Object.values(checks).every(Boolean),
    failingA11yAudits: failingA11yAudits(lhr),
    runtimeError: lhr.runtimeError ? { code: lhr.runtimeError.code, message: lhr.runtimeError.message } : null,
    lighthouseVersion: lhr.lighthouseVersion,
    finalUrl: lhr.finalDisplayedUrl ?? lhr.finalUrl ?? null,
    fetchTime: lhr.fetchTime ?? null,
  };
}

async function auditRoute(chromePort, url, route, thresholds) {
  const flags = {
    port: chromePort,
    output: ['json', 'html'],
    logLevel: 'error',
    onlyCategories: CATEGORIES,
  };
  const result = await lighthouse(url, flags);
  if (!result || !result.lhr) throw new Error(`lighthouse returned no result for ${url}`);
  const [jsonReport, htmlReport] = Array.isArray(result.report) ? result.report : [result.report, ''];
  const jsonPath = join(OUT_DIR, `${route.id}.report.json`);
  const htmlPath = join(OUT_DIR, `${route.id}.report.html`);
  writeFileSync(jsonPath, typeof jsonReport === 'string' ? jsonReport : JSON.stringify(jsonReport), 'utf8');
  writeFileSync(htmlPath, typeof htmlReport === 'string' ? htmlReport : String(htmlReport), 'utf8');
  const summary = summarize(result.lhr, thresholds);
  if (summary.runtimeError) summary.pass = false;
  return { ...summary, jsonReport: `reports/perf/lighthouse/${route.id}.report.json`, htmlReport: `reports/perf/lighthouse/${route.id}.report.html` };
}

function pad(value, width, alignRight = false) {
  const text = String(value);
  return alignRight ? text.padStart(width) : text.padEnd(width);
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const budgets = JSON.parse(readFileSync(join(REPO_ROOT, 'perf-budgets.json'), 'utf8'));
  const lh = budgets.lighthouse;
  const thresholds = lh.thresholds;

  console.log('Perf Lighthouse audit — production build, mobile preset (C2)');
  console.log(`budgets: perf-budgets.json (Perf >= ${thresholds.performance}, A11y >= ${thresholds.accessibility}, ` +
    `LCP <= ${thresholds.largestContentfulPaintMs} ms, CLS <= ${thresholds.cumulativeLayoutShift})\n`);

  if (args.build) {
    console.log('> npm run build -w @campus-event/web');
    if (!runWebBuild(REPO_ROOT)) return 1;
    console.log('');
  }

  const chromePath = resolveChromePath(args.chromePath);
  console.log(`chrome: ${chromePath ?? '(chrome-launcher auto-detect)'}`);
  mkdirSync(OUT_DIR, { recursive: true });

  const summary = await withTempServer({ build: false, log: (line) => console.log(line) }, async ({ baseUrl, databasePath }) => {
    const eventId = readPublishedEventId(databasePath);
    const routes = lh.routes.map((route) => ({
      id: route.id,
      path: route.path.replace('{eventId}', eventId),
      url: baseUrl + route.path.replace('{eventId}', eventId),
    }));
    console.log(`routes: ${routes.map((route) => route.path).join(', ')}\n`);

    const chrome = await chromeLauncher.launch({
      chromePath,
      logLevel: 'error',
      chromeFlags: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars'],
    });
    console.log(`chrome launched (port ${chrome.port})`);
    try {
      const results = [];
      for (const route of routes) {
        const started = Date.now();
        const result = await auditRoute(chrome.port, route.url, route, thresholds);
        results.push({ id: route.id, path: route.path, url: route.url, ...result });
        const s = result.scores;
        console.log(
          `  ${pad(route.path, 48)} perf ${pad(s.performance, 5, true)}  a11y ${pad(s.accessibility, 5, true)}  ` +
            `bp ${pad(s['best-practices'], 5, true)}  seo ${pad(s.seo, 5, true)}  LCP ${pad(result.metrics.lcpMs, 6, true)} ms  ` +
            `CLS ${pad(result.metrics.cls, 6, true)}  ${result.pass ? 'PASS' : 'FAIL'}  (${((Date.now() - started) / 1000).toFixed(1)} s)`,
        );
      }
      return {
        generatedAt: new Date().toISOString(),
        tool: 'scripts/perf/lighthouse.mjs',
        lighthouse: results[0]?.lighthouseVersion ?? null,
        preset: lh.preset,
        throttlingMethod: lh.throttlingMethod,
        numberOfRuns: lh.numberOfRuns,
        target: lh.target,
        thresholds,
        routes: results,
        pass: results.every((result) => result.pass),
      };
    } finally {
      try {
        await chrome.kill();
      } catch {
        // Chrome already exited.
      }
    }
  });

  console.log('');
  for (const route of summary.routes) {
    const failedChecks = Object.entries(route.checks).filter(([, ok]) => !ok).map(([name]) => name);
    if (route.runtimeError) console.log(`  ${route.path}: runtime error ${route.runtimeError.code} — ${route.runtimeError.message}`);
    if (failedChecks.length > 0) console.log(`  ${route.path}: missed budget -> ${failedChecks.join(', ')}`);
    if (route.failingA11yAudits.length > 0) {
      console.log(`  ${route.path}: failing a11y audits -> ${route.failingA11yAudits.map((a) => `${a.id} (${a.items} item${a.items === 1 ? '' : 's'})`).join(', ')}`);
    }
  }

  writeFileSync(SUMMARY_PATH, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  console.log(`\nReports: ${OUT_DIR}`);
  console.log(`Result: ${summary.pass ? 'PASS' : 'FAIL'} — Lighthouse mobile, ${summary.routes.length} route(s); summary written to ${SUMMARY_PATH}`);
  return summary.pass ? 0 : 1;
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  const a = resolve(entry);
  const b = resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectRun()) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`lighthouse: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      process.exitCode = 1;
    },
  );
}
