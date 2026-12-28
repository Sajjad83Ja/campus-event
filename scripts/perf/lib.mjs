// Shared, dependency-free helpers for the performance scripts (C2).
// Pure functions are exported so scripts/perf/check-size.test.mjs can unit-test them with
// `node --test` (traceability tag @R47 lives in that test file).
import { gzipSync } from 'node:zlib';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, relative, resolve, sep } from 'node:path';

/** 1 KB = 1024 bytes (KiB), matching perf-budgets.json `units.kb`. */
export const KB = 1024;

/** Upper bound of findings reported per rule per file (keeps the scan output bounded). */
export const MAX_MATCHES_PER_RULE = 20;

// ---------------------------------------------------------------------------
// index.html parsing -> initial assets
// ---------------------------------------------------------------------------

const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const LINK_TAG_RE = /<link\b([^>]*?)\/?>/gi;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
const JS_SCRIPT_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript']);

/** Parses the attributes of one HTML start tag into a lowercased name -> value map. */
export function parseTagAttributes(tagText) {
  const attrs = {};
  for (const match of tagText.matchAll(ATTR_RE)) {
    const name = match[1].toLowerCase();
    if (name in attrs) continue; // first occurrence wins, like HTML
    attrs[name] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attrs;
}

/**
 * Normalizes a URL found in index.html to a dist-relative POSIX path.
 * Returns null for external URLs (http:, https:, //, data:, ...) or paths that escape the dist root.
 */
export function normalizeAssetPath(url) {
  if (typeof url !== 'string') return null;
  let value = url.trim();
  if (value === '') return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value)) return null;
  value = value.split('#')[0].split('?')[0];
  value = value.replace(/\\/g, '/').replace(/^\.?\//, '');
  if (value === '' || value.startsWith('/')) return null;
  const segments = value.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.length === 0 || segments.includes('..')) return null;
  return segments.join('/');
}

function isJsPath(path) {
  return /\.m?js$/i.test(path);
}

function isCssPath(path) {
  return /\.css$/i.test(path);
}

/**
 * Extracts the assets the built index.html loads on first paint (C2: initial chunks only).
 *   - JS: <script src> ending .js/.mjs (module or classic) + inline JS <script> bodies
 *         + <link rel="modulepreload"> / <link rel="preload" as="script"> hrefs ending .js/.mjs
 *   - CSS: <link rel="stylesheet"> + <link rel="preload" as="style"> hrefs ending .css
 * Lazy route chunks are not referenced by index.html and are therefore not counted.
 * Returns { js: string[], css: string[], inlineJs: { label: string, code: string }[] }.
 */
export function parseInitialAssets(html) {
  const js = [];
  const css = [];
  const inlineJs = [];
  const seenJs = new Set();
  const seenCss = new Set();
  const addJs = (path) => {
    if (!path || seenJs.has(path)) return;
    seenJs.add(path);
    js.push(path);
  };
  const addCss = (path) => {
    if (!path || seenCss.has(path)) return;
    seenCss.add(path);
    css.push(path);
  };

  let inlineIndex = 0;
  for (const match of html.matchAll(SCRIPT_TAG_RE)) {
    const attrs = parseTagAttributes(match[1]);
    const src = attrs.src;
    if (src !== undefined && src.trim() !== '') {
      const path = normalizeAssetPath(src);
      if (path && isJsPath(path)) addJs(path);
      continue;
    }
    // Inline script: only count JS bodies (ignore importmap / application/json data blocks).
    const type = (attrs.type ?? '').trim().toLowerCase();
    if (!JS_SCRIPT_TYPES.has(type)) continue;
    const code = match[2].trim();
    if (code === '') continue;
    inlineIndex += 1;
    inlineJs.push({ label: `index.html#inline-script-${inlineIndex}`, code: match[2] });
  }

  for (const match of html.matchAll(LINK_TAG_RE)) {
    const attrs = parseTagAttributes(match[1]);
    const rel = (attrs.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const href = attrs.href;
    if (href === undefined) continue;
    const path = normalizeAssetPath(href);
    if (!path) continue;
    const as = (attrs.as ?? '').toLowerCase();
    if ((rel.includes('modulepreload') || (rel.includes('preload') && as === 'script')) && isJsPath(path)) {
      addJs(path);
    } else if ((rel.includes('stylesheet') || (rel.includes('preload') && as === 'style')) && isCssPath(path)) {
      addCss(path);
    }
  }

  return { js, css, inlineJs };
}

// ---------------------------------------------------------------------------
// gzip measurement + budget evaluation
// ---------------------------------------------------------------------------

/** Gzip size in bytes at maximum compression (level 9), per perf-budgets.json `units.gzip`. */
export function gzipSize(buffer) {
  return gzipSync(buffer, { level: 9 }).length;
}

/**
 * Measures the initial assets of a built SPA directory.
 * `readFile` is injectable so tests can avoid the filesystem.
 * Returns { js, css, inlineJs, initialJsRawBytes, initialJsGzipBytes, initialCssRawBytes, initialCssGzipBytes }.
 */
export function measureInitialAssets(distDir, parsed, readFile = readFileSync) {
  const measureFile = (relPath) => {
    const buffer = readFile(resolve(distDir, ...relPath.split('/')));
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), 'utf8');
    return { path: relPath, rawBytes: bytes.length, gzipBytes: gzipSize(bytes) };
  };
  const js = parsed.js.map(measureFile);
  const css = parsed.css.map(measureFile);
  const inlineJs = parsed.inlineJs.map((entry) => {
    const bytes = Buffer.from(entry.code, 'utf8');
    return { path: entry.label, rawBytes: bytes.length, gzipBytes: gzipSize(bytes) };
  });
  const sum = (list, key) => list.reduce((total, item) => total + item[key], 0);
  return {
    js,
    css,
    inlineJs,
    initialJsRawBytes: sum(js, 'rawBytes') + sum(inlineJs, 'rawBytes'),
    initialJsGzipBytes: sum(js, 'gzipBytes') + sum(inlineJs, 'gzipBytes'),
    initialCssRawBytes: sum(css, 'rawBytes'),
    initialCssGzipBytes: sum(css, 'gzipBytes'),
  };
}

/** Compares a gzip byte total with a KB budget. The budget is inclusive (total <= budget passes). */
export function evaluateBudget(gzipBytes, budgetKb) {
  const budgetBytes = Math.round(budgetKb * KB);
  return {
    budgetKb,
    budgetBytes,
    gzipBytes,
    pass: gzipBytes <= budgetBytes,
    ratio: budgetBytes > 0 ? gzipBytes / budgetBytes : Infinity,
  };
}

// ---------------------------------------------------------------------------
// secret scan (R47: server-only names / values must not appear in the SPA bundle)
// ---------------------------------------------------------------------------

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds the scan rules from perf-budgets.json `secretScan` plus the ambient environment:
 *   - patterns: regex identifiers from budgets (case-insensitive when flags contain "i")
 *   - literals: exact strings from budgets (e.g. the synthetic demo seed password)
 *   - env values: exact values of ADMIN_PASSWORD / ADMIN_EMAIL / DATABASE_PATH when set and
 *     at least `envValuesMinLength` characters long (never echoed in full)
 * Each rule is { name, kind: 'pattern' | 'literal' | 'env', regex: RegExp, allow: string[] }.
 */
export function compileSecretRules(budgets, env = {}) {
  const cfg = budgets.secretScan ?? {};
  const rules = [];
  for (const pattern of cfg.patterns ?? []) {
    if (!pattern || typeof pattern.regex !== 'string' || pattern.regex === '') continue;
    const flags = String(pattern.flags ?? '').includes('i') ? 'i' : '';
    rules.push({
      name: pattern.name ?? pattern.regex,
      kind: 'pattern',
      regex: new RegExp(pattern.regex, flags),
      allow: Array.isArray(pattern.allow) ? pattern.allow.slice() : [],
    });
  }
  for (const literal of cfg.literals ?? []) {
    if (!literal || typeof literal.value !== 'string' || literal.value.length < 5) continue;
    rules.push({
      name: literal.name ?? 'literal',
      kind: 'literal',
      regex: new RegExp(escapeRegExp(literal.value), ''),
      allow: [],
    });
  }
  const minLength = Number.isInteger(cfg.envValuesMinLength) ? cfg.envValuesMinLength : 6;
  for (const envName of cfg.envValues ?? []) {
    const raw = env[envName];
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (value.length < minLength) continue;
    rules.push({
      name: `env:${envName}`,
      kind: 'env',
      regex: new RegExp(escapeRegExp(value), ''),
      allow: [],
    });
  }
  return rules;
}

/** Masks a matched value to its first `visible` characters (never returns the full value). */
export function maskValue(value, visible = 4) {
  const text = String(value);
  if (text.length <= visible) return `${text.slice(0, 2)}…`;
  return `${text.slice(0, visible)}…`;
}

/** Precomputes the start offset of every line in `text` for O(log n) line/column lookups. */
export function buildLineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

/** Converts a string offset to a 1-based { line, column }. */
export function positionAt(lineStarts, index) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (lineStarts[mid] <= index) low = mid;
    else high = mid - 1;
  }
  return { line: low + 1, column: index - lineStarts[low] + 1 };
}

/**
 * Scans one text blob with the compiled rules. Returns findings:
 *   { rule, kind, line, column, excerpt }
 * `excerpt` is the matched identifier for pattern rules (the rule name itself) and a masked
 * value (first 4 chars) for literal / env-value rules so secrets are never printed in full.
 * Matches listed in a rule's `allow` array (e.g. the public SESSION_EXPIRED error code) are skipped.
 */
export function scanText(text, rules) {
  const lineStarts = buildLineIndex(text);
  const findings = [];
  for (const rule of rules) {
    const flags = rule.regex.flags.replace(/g/g, '') + 'g';
    const re = new RegExp(rule.regex.source, flags);
    const allow = new Set(rule.allow ?? []);
    let count = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      if (allow.has(match[0])) continue;
      const { line, column } = positionAt(lineStarts, match.index);
      findings.push({
        rule: rule.name,
        kind: rule.kind,
        line,
        column,
        excerpt: rule.kind === 'pattern' ? match[0] : maskValue(match[0]),
      });
      count += 1;
      if (count >= MAX_MATCHES_PER_RULE) break;
    }
  }
  return findings;
}

/** Recursively lists regular files under `dir` (absolute paths, sorted for deterministic output). */
export function walkFiles(dir) {
  const out = [];
  const visit = (current) => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = resolve(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  visit(dir);
  return out;
}

/**
 * Scans every text file in `distDir` (by extension) with the compiled rules.
 * Returns { filesScanned, files, findings } with dist-relative POSIX file paths.
 */
export function scanDirectory(distDir, rules, textExtensions) {
  const allowed = new Set((textExtensions ?? []).map((ext) => String(ext).toLowerCase()));
  const allFiles = walkFiles(distDir);
  const files = allFiles.filter((file) => allowed.has(extname(file).toLowerCase()));
  const findings = [];
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const rel = relative(distDir, file).split(sep).join('/');
    for (const finding of scanText(text, rules)) findings.push({ file: rel, ...finding });
  }
  return {
    filesScanned: files.length,
    files: files.map((file) => relative(distDir, file).split(sep).join('/')),
    findings,
  };
}
