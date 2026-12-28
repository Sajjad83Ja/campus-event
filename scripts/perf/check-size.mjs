#!/usr/bin/env node
// Perf size check + secret scan for the built SPA (C2, R47; specs/001/tasks.md C2).
//
//   npm run size                 # from the repo root (runs this file)
//   node scripts/perf/check-size.mjs [--no-report] [--skip-build]
//
// Steps:
//   1. Build the web workspace (`npm run build -w @campus-event/web` = tsc --noEmit + vite build).
//   2. Parse src/web/dist/index.html for the assets loaded on first paint (entry script +
//      modulepreload/preload JS + inline JS; CSS is measured for information).
//   3. Sum gzip sizes (node:zlib gzipSync, level 9) and compare with perf-budgets.json
//      `bundle.initialJsGzipKb` (250 KB gz). Over budget -> exit 1.
//   4. Scan every text file in src/web/dist for server-only names/values (perf-budgets.json
//      `secretScan` + ambient ADMIN_PASSWORD / ADMIN_EMAIL / DATABASE_PATH values). Any hit ->
//      exit 1; matched values are printed masked to the first 4 characters.
//   5. Write the machine-readable evidence to reports/perf/size.json (unless --no-report).
//
// The pure helpers live in scripts/perf/lib.mjs and are unit-tested by check-size.test.mjs.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compileSecretRules,
  evaluateBudget,
  gzipSize,
  measureInitialAssets,
  parseInitialAssets,
  scanDirectory,
  walkFiles,
} from './lib.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST_DIR = join(REPO_ROOT, 'src', 'web', 'dist');
const REPORT_PATH = join(REPO_ROOT, 'reports', 'perf', 'size.json');

function toKb(bytes) {
  return (bytes / 1024).toFixed(1);
}

function pad(value, width, alignRight = false) {
  const text = String(value);
  return alignRight ? text.padStart(width) : text.padEnd(width);
}

/** Runs the web workspace build (tsc --noEmit + vite build) with inherited stdio. */
export function runWebBuild(root = REPO_ROOT) {
  // Single command string + shell: works for npm.cmd on Windows without DEP0190 (no args array).
  const result = spawnSync('npm run build -w @campus-event/web', {
    cwd: root,
    stdio: 'inherit',
    shell: true,
  });
  if (result.error) {
    console.error(`size: failed to start the web build: ${result.error.message}`);
    return false;
  }
  if (result.status !== 0) {
    console.error(`size: web build failed (exit ${result.status ?? 'signal ' + String(result.signal)})`);
    return false;
  }
  return true;
}

/** Measures every other JS file in the dist directory (lazy route chunks; informational). */
function measureOtherJs(distDir, initialJsPaths) {
  const initial = new Set(initialJsPaths);
  const others = walkFiles(distDir)
    .map((file) => relative(distDir, file).split(sep).join('/'))
    .filter((rel) => /\.m?js$/i.test(extname(rel)) && !initial.has(rel));
  return others.map((rel) => {
    const buffer = readFileSync(resolve(distDir, ...rel.split('/')));
    return { path: rel, rawBytes: buffer.length, gzipBytes: gzipSize(buffer) };
  });
}

function loadAmbientEnv(root) {
  // Pick up a local .env (never printed) so its ADMIN_* values are scanned for too.
  try {
    process.loadEnvFile(resolve(root, '.env'));
  } catch {
    // No .env file: process environment only.
  }
  return process.env;
}

export function main(argv = process.argv.slice(2)) {
  const skipBuild = argv.includes('--skip-build');
  const writeReport = !argv.includes('--no-report');

  const budgets = JSON.parse(readFileSync(join(REPO_ROOT, 'perf-budgets.json'), 'utf8'));
  const budgetKb = budgets.bundle.initialJsGzipKb;

  console.log('Perf size check — @campus-event/web production build (C2)');
  console.log(`budgets: perf-budgets.json (initial JS <= ${budgetKb} KB gzip, level 9; 1 KB = 1024 B)\n`);

  if (!skipBuild) {
    console.log('> npm run build -w @campus-event/web');
    if (!runWebBuild(REPO_ROOT)) return 1;
    console.log('');
  }

  const indexHtmlPath = join(DIST_DIR, 'index.html');
  if (!existsSync(indexHtmlPath)) {
    console.error(`size: ${indexHtmlPath} is missing — build the web workspace first.`);
    return 1;
  }

  const html = readFileSync(indexHtmlPath, 'utf8');
  const parsed = parseInitialAssets(html);
  if (parsed.js.length === 0 && parsed.inlineJs.length === 0) {
    console.error('size: no initial JS found in src/web/dist/index.html — unexpected build output.');
    return 1;
  }

  const measured = measureInitialAssets(DIST_DIR, parsed);
  const budget = evaluateBudget(measured.initialJsGzipBytes, budgetKb);
  const otherJs = measureOtherJs(DIST_DIR, parsed.js);
  const otherJsRaw = otherJs.reduce((total, item) => total + item.rawBytes, 0);
  const otherJsGzip = otherJs.reduce((total, item) => total + item.gzipBytes, 0);

  // --- table ---
  const fileWidth = Math.max(40, ...[...measured.js, ...measured.css, ...measured.inlineJs].map((f) => f.path.length + 2));
  console.log('Initial assets referenced by src/web/dist/index.html');
  console.log(`  ${pad('file', fileWidth)}${pad('raw KB', 10, true)}${pad('gzip KB', 10, true)}`);
  for (const asset of [...measured.js, ...measured.inlineJs]) {
    console.log(`  ${pad(asset.path, fileWidth)}${pad(toKb(asset.rawBytes), 10, true)}${pad(toKb(asset.gzipBytes), 10, true)}`);
  }
  console.log(`  ${'-'.repeat(fileWidth + 20)}`);
  const jsCount = measured.js.length + measured.inlineJs.length;
  console.log(
    `  ${pad(`initial JS (${jsCount} file${jsCount === 1 ? '' : 's'})`, fileWidth)}` +
      `${pad(toKb(measured.initialJsRawBytes), 10, true)}${pad(toKb(measured.initialJsGzipBytes), 10, true)}` +
      `  / ${toKb(budget.budgetBytes)} KB gz  ${budget.pass ? 'PASS' : 'FAIL'} (${(budget.ratio * 100).toFixed(1)}% of budget)`,
  );
  if (measured.css.length > 0) {
    for (const asset of measured.css) {
      console.log(`  ${pad(asset.path, fileWidth)}${pad(toKb(asset.rawBytes), 10, true)}${pad(toKb(asset.gzipBytes), 10, true)}  (CSS, informational)`);
    }
    console.log(
      `  ${pad(`initial CSS (${measured.css.length} file${measured.css.length === 1 ? '' : 's'}, no budget)`, fileWidth)}` +
        `${pad(toKb(measured.initialCssRawBytes), 10, true)}${pad(toKb(measured.initialCssGzipBytes), 10, true)}`,
    );
  }
  if (otherJs.length > 0) {
    console.log(
      `\nLazy route chunks not counted toward the initial budget: ${otherJs.length} JS file(s), ` +
        `${toKb(otherJsRaw)} KB raw / ${toKb(otherJsGzip)} KB gz`,
    );
  }

  // --- secret scan ---
  const env = loadAmbientEnv(REPO_ROOT);
  const rules = compileSecretRules(budgets, env);
  const scan = scanDirectory(DIST_DIR, rules, budgets.secretScan?.textExtensions);
  const patternRules = rules.filter((rule) => rule.kind === 'pattern');
  const valueRules = rules.filter((rule) => rule.kind !== 'pattern');
  console.log(
    `\nSecret scan of src/web/dist: ${patternRules.length} pattern(s), ${valueRules.length} literal/env value rule(s), ` +
      `${scan.filesScanned} text file(s)`,
  );
  if (scan.findings.length === 0) {
    console.log('  PASS — no server-only names or secret values found');
  } else {
    console.log(`  FAIL — ${scan.findings.length} finding(s):`);
    for (const finding of scan.findings) {
      console.log(`    ${finding.file}:${finding.line}:${finding.column}  [${finding.rule}]  ${finding.excerpt}`);
    }
  }

  const pass = budget.pass && scan.findings.length === 0;
  console.log(
    `\nResult: ${pass ? 'PASS' : 'FAIL'} — initial JS ${toKb(measured.initialJsGzipBytes)} KB gz / ${toKb(budget.budgetBytes)} KB budget; ` +
      `secret scan ${scan.findings.length === 0 ? 'clean' : `${scan.findings.length} finding(s)`}`,
  );
  if (!budget.pass) {
    console.error(
      `size: FAIL — initial JS is ${toKb(measured.initialJsGzipBytes)} KB gz, over the ${budgetKb} KB gz budget by ` +
        `${toKb(measured.initialJsGzipBytes - budget.budgetBytes)} KB. Trim the initial bundle or lazy-load routes.`,
    );
  }
  if (scan.findings.length > 0) {
    console.error('size: FAIL — secret scan found server-only names/values in src/web/dist (R47).');
  }

  if (writeReport) {
    const report = {
      generatedAt: new Date().toISOString(),
      tool: 'scripts/perf/check-size.mjs',
      node: process.version,
      budget: { initialJsGzipKb: budgetKb, initialJsGzipBytes: budget.budgetBytes, compression: 'gzip level 9' },
      initialJs: {
        files: [...measured.js, ...measured.inlineJs],
        rawBytes: measured.initialJsRawBytes,
        gzipBytes: measured.initialJsGzipBytes,
        gzipKb: Number(toKb(measured.initialJsGzipBytes)),
        percentOfBudget: Number((budget.ratio * 100).toFixed(1)),
        pass: budget.pass,
      },
      initialCss: {
        files: measured.css,
        rawBytes: measured.initialCssRawBytes,
        gzipBytes: measured.initialCssGzipBytes,
        gzipKb: Number(toKb(measured.initialCssGzipBytes)),
        informational: true,
      },
      lazyJs: {
        files: otherJs,
        rawBytes: otherJsRaw,
        gzipBytes: otherJsGzip,
        gzipKb: Number(toKb(otherJsGzip)),
        informational: true,
      },
      secretScan: {
        filesScanned: scan.filesScanned,
        patternRules: patternRules.map((rule) => rule.name),
        valueRuleCount: valueRules.length,
        findings: scan.findings,
        pass: scan.findings.length === 0,
      },
      pass,
    };
    mkdirSync(dirname(REPORT_PATH), { recursive: true });
    writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`Report written to ${REPORT_PATH}`);
  }

  return pass ? 0 : 1;
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  const a = resolve(entry);
  const b = resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectRun()) {
  process.exitCode = main();
}
