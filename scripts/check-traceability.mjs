#!/usr/bin/env node
// Requirement traceability check: every in-scope requirement (Must/Should, R1..R58) needs at least
// one @R<n> tag in a test file. Scans all *.test.* / *.spec.* files outside build/vendor dirs.
// Usage: node scripts/check-traceability.mjs [--strict]
//   --strict  exit 1 when any in-scope requirement has no @R tag
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const strict = process.argv.includes('--strict');
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'coverage',
  'playwright-report',
  'test-results',
  'reports',
  '.vite',
]);
const TEST_FILE_RE = /\.(test|spec)\.(ts|tsx|js|jsx|mjs)$/;
const TAG_RE = /@R(\d+)\b/g;
// Used only when specs/001/tasks.md cannot be read: R1..R58 are Must/Should, R59..R61 are Could.
const FALLBACK_IN_SCOPE = Array.from({ length: 58 }, (_, i) => i + 1);

function readRequirements() {
  try {
    const md = readFileSync(join(ROOT, 'specs', '001', 'tasks.md'), 'utf8');
    const ids = new Set();
    for (const line of md.split(/\r?\n/)) {
      const m = /^\|\s*R(\d+)(?:\s*[–-]\s*R(\d+))?\s*\|\s*(Must|Should|Could)\b/.exec(line);
      if (!m || m[3] === 'Could') continue;
      const from = Number(m[1]);
      const to = m[2] ? Number(m[2]) : from;
      for (let n = from; n <= to; n += 1) ids.add(n);
    }
    if (ids.size > 0) {
      return { ids: [...ids].sort((a, b) => a - b), source: 'specs/001/tasks.md' };
    }
  } catch {
    // tasks.md missing or unreadable: use the compiled list
  }
  return { ids: FALLBACK_IN_SCOPE, source: 'built-in list' };
}

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // missing directory is not an error
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out);
    } else if (entry.isFile() && TEST_FILE_RE.test(entry.name)) {
      out.push(full);
    }
  }
}

const { ids, source } = readRequirements();
const inScope = new Set(ids);
const testFiles = [];
walk(ROOT, testFiles);

const tagged = new Set();
let tagCount = 0;
for (const file of testFiles) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const m of text.matchAll(TAG_RE)) {
    tagCount += 1;
    tagged.add(Number(m[1]));
  }
}

const covered = ids.filter((id) => tagged.has(id));
const missing = ids.filter((id) => !tagged.has(id));
const outOfScope = [...tagged].filter((id) => !inScope.has(id)).sort((a, b) => a - b);

console.log(
  `traceability: ${testFiles.length} test file(s) scanned, ${tagCount} tags found, ` +
    `${missing.length} requirements pending, ${covered.length}/${ids.length} covered (source: ${source})`,
);
if (missing.length > 0) {
  console.log(`pending: ${missing.map((id) => `R${id}`).join(' ')}`);
}
if (outOfScope.length > 0) {
  console.log(`tags outside in-scope list: ${outOfScope.map((id) => `R${id}`).join(' ')}`);
}

if (strict && missing.length > 0) {
  console.error(`traceability: FAIL (--strict) — ${missing.length} in-scope requirement(s) have no @R tag`);
  process.exit(1);
}
