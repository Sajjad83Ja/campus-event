// Self-test for the perf size check and secret scan (C2; R47 — secrets stay server-side, no
// server-only names/values in the SPA bundle). Run with:
//   node --test scripts/perf/check-size.test.mjs
// Uses node:test (not Vitest) so it lives next to the script it tests and is picked up by
// scripts/check-traceability.mjs as a *.test.mjs file carrying @R47.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import {
  compileSecretRules,
  evaluateBudget,
  gzipSize,
  measureInitialAssets,
  parseInitialAssets,
  positionAt,
  buildLineIndex,
  scanText,
  KB,
} from './lib.mjs';

const BUDGETS = JSON.parse(readFileSync(new URL('../../perf-budgets.json', import.meta.url), 'utf8'));

test('@R47 initial-chunk selection: entry script, modulepreload and inline JS only', () => {
  const html = `<!doctype html>
<html lang="fa" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" href="/favicon.svg" />
    <script type="module" crossorigin src="/assets/index-Entry1.js"></script>
    <script type="module" crossorigin src="https://cdn.example.com/analytics.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/vendor-Pre1.js">
    <link rel="modulepreload" href="./assets/vendor-Pre1.js">
    <link rel="preload" as="script" href="/assets/runtime-Pre2.mjs">
    <link rel="stylesheet" crossorigin href="/assets/index-Style1.css">
    <link rel="preload" as="style" href="/assets/extra-Style2.css">
    <link rel="preload" as="font" href="/fonts/Vazirmatn-arabic.woff2" crossorigin>
    <link rel="manifest" href="/manifest.webmanifest">
    <script type="importmap">{"imports":{}}</script>
    <script>window.__boot = 1;</script>
    <script type="application/json" id="data">{"a":1}</script>
  </head>
  <body><div id="root"></div></body>
</html>`;

  const parsed = parseInitialAssets(html);
  // Lazy chunks (React.lazy) are never referenced by index.html, so they cannot be counted here.
  assert.deepEqual(parsed.js, [
    'assets/index-Entry1.js',
    'assets/vendor-Pre1.js',
    'assets/runtime-Pre2.mjs',
  ]);
  assert.deepEqual(parsed.css, ['assets/index-Style1.css', 'assets/extra-Style2.css']);
  assert.equal(parsed.inlineJs.length, 1);
  assert.match(parsed.inlineJs[0].code, /__boot/);
  assert.equal(parsed.inlineJs[0].label, 'index.html#inline-script-1');
});

test('@R47 initial-chunk selection ignores paths that escape dist and handles query strings', () => {
  const html = [
    '<script type="module" src="/assets/index-A.js?v=1"></script>',
    '<script type="module" src="../outside.js"></script>',
    '<script type="module" src="/assets/lazy-B.js"></script>',
    '<link rel="modulepreload" href="/assets/shared-C.js#frag">',
  ].join('\n');
  const parsed = parseInitialAssets(html);
  assert.deepEqual(parsed.js, ['assets/index-A.js', 'assets/lazy-B.js', 'assets/shared-C.js']);
});

test('@R47 gzip summation uses level-9 gzip bytes and compares against the KB budget', () => {
  const sample = Buffer.from('campus-event '.repeat(400), 'utf8');
  assert.equal(gzipSize(sample), gzipSync(sample, { level: 9 }).length);
  assert.ok(gzipSize(sample) < sample.length);

  const parsed = {
    js: ['assets/a.js', 'assets/b.js'],
    css: ['assets/a.css'],
    inlineJs: [{ label: 'index.html#inline-script-1', code: 'console.log(1);' }],
  };
  const files = {
    'assets/a.js': Buffer.from('a'.repeat(1000)),
    'assets/b.js': Buffer.from('b'.repeat(2000)),
    'assets/a.css': Buffer.from('body{color:red}'),
  };
  const readVirtual = (absolutePath) => files[absolutePath.split(/[\\/]/).slice(-2).join('/')];
  const measured = measureInitialAssets('/virtual-dist', parsed, readVirtual);

  assert.equal(measured.js.length, 2);
  assert.equal(measured.initialJsRawBytes, 3000 + Buffer.byteLength('console.log(1);'));
  assert.equal(
    measured.initialJsGzipBytes,
    gzipSize(files['assets/a.js']) + gzipSize(files['assets/b.js']) + gzipSize(Buffer.from('console.log(1);')),
  );
  assert.equal(measured.initialCssGzipBytes, gzipSize(files['assets/a.css']));

  // Budget is inclusive: exactly 250 KB gz passes, one byte more fails.
  assert.equal(KB, 1024);
  assert.equal(evaluateBudget(250 * KB, 250).pass, true);
  assert.equal(evaluateBudget(250 * KB + 1, 250).pass, false);
  assert.equal(evaluateBudget(100 * KB, 250).ratio, 0.4);
  assert.equal(BUDGETS.bundle.initialJsGzipKb, 250);
});

test('@R47 secret scan flags server-only names, allows the public SESSION_EXPIRED error code', () => {
  const rules = compileSecretRules(BUDGETS, {});
  const ruleNames = rules.filter((rule) => rule.kind === 'pattern').map((rule) => rule.name);
  for (const required of [
    'ADMIN_PASSWORD',
    'DATABASE_PATH',
    'ADMIN_EMAIL',
    'SESSION_',
    'IDEMPOTENCY_KEY_MAX',
    'TRUST_PROXY',
    'sqlite',
    'process.env',
    'db/data',
  ]) {
    assert.ok(ruleNames.includes(required), `missing secret-scan pattern ${required}`);
  }

  const text = [
    'const codes = ["SESSION_EXPIRED", "UNAUTHENTICATED"];',
    'const leak1 = "SESSION_COOKIE_NAME";',
    'const leak2 = "ADMIN_PASSWORD"; const leak3 = "DATABASE_PATH"; const leak4 = "ADMIN_EMAIL";',
    'const leak5 = "process.env"; const leak6 = "db/data/app.db"; const leak7 = "better-sqlite3"; const leak8 = "bcryptjs";',
    'const leak9 = "Student1234";',
  ].join('\n');

  const findings = scanText(text, rules);
  const byRule = new Map(findings.map((finding) => [finding.rule, finding]));

  // Public API error code rendered by the SPA: allowed, no finding for line 1.
  assert.equal(findings.some((finding) => finding.line === 1), false);
  // Every other SESSION_* identifier is flagged with the full token.
  assert.equal(byRule.get('SESSION_')?.line, 2);
  assert.equal(byRule.get('SESSION_')?.excerpt, 'SESSION_COOKIE_NAME');
  assert.equal(byRule.get('ADMIN_PASSWORD')?.line, 3);
  assert.equal(byRule.get('DATABASE_PATH')?.line, 3);
  assert.equal(byRule.get('ADMIN_EMAIL')?.line, 3);
  assert.equal(byRule.get('process.env')?.line, 4);
  assert.equal(byRule.get('db/data')?.line, 4);
  assert.equal(byRule.get('sqlite')?.line, 4);
  assert.equal(byRule.get('bcrypt')?.line, 4);

  // The hardcoded demo seed password is matched as a literal and only reported masked.
  const literal = byRule.get('demo-seed-password');
  assert.ok(literal, 'expected the demo seed password literal rule to fire');
  assert.equal(literal.kind, 'literal');
  assert.equal(literal.excerpt, 'Stud…');
  assert.equal(JSON.stringify(findings).includes('Student1234'), false);
});

test('@R47 secret scan covers ambient ADMIN_PASSWORD / ADMIN_EMAIL values without echoing them', () => {
  const env = {
    ADMIN_PASSWORD: 'Sup3rSecretPass!',
    ADMIN_EMAIL: 'boss@example.org',
    DATABASE_PATH: 'db/data/app.db',
    UNRELATED: 'ignored-value',
  };
  const rules = compileSecretRules(BUDGETS, env);
  const findings = scanText('const a = "Sup3rSecretPass!"; const b = "boss@example.org";', rules);

  const password = findings.find((finding) => finding.rule === 'env:ADMIN_PASSWORD');
  const email = findings.find((finding) => finding.rule === 'env:ADMIN_EMAIL');
  assert.ok(password);
  assert.ok(email);
  assert.equal(password.kind, 'env');
  assert.equal(password.excerpt, 'Sup3…');
  assert.equal(email.excerpt, 'boss…');
  assert.equal(JSON.stringify(findings).includes('Sup3rSecretPass!'), false);
  assert.equal(JSON.stringify(findings).includes('boss@example.org'), false);
  assert.equal(rules.some((rule) => rule.name.includes('UNRELATED')), false);
});

test('@R47 scan positions are 1-based line and column', () => {
  const text = 'first line\nsecond line\n  third DATABASE_PATH here';
  const starts = buildLineIndex(text);
  const index = text.indexOf('DATABASE_PATH');
  const pos = positionAt(starts, index);
  assert.deepEqual(pos, { line: 3, column: 9 });
});
