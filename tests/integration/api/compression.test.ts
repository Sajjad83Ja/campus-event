// Integration tests for response compression (D1 perf fix: gzip / brotli via node:zlib).
// Verifies negotiated encoding on SPA HTML, hashed assets and API JSON; identity behaviour
// without / with `identity` / q=0; Vary; thresholds; non-compressible types; HEAD; 304 / ETag;
// Range; and that security headers, Cache-Control and error envelopes survive compression.
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { get as httpGet, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import type { Express, Router } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, pickContentEncoding } from '../../../src/api/app';
import { loadConfig, type Config } from '../../../src/api/config';
import { createLogger } from '../../../src/api/lib/logger';
import { CSP_POLICY, HSTS_VALUE, PERMISSIONS_POLICY } from '../../../src/api/middleware/security-headers';

const ORIGIN = 'http://localhost:3001';
const silentLogger = createLogger({ write: () => {} });

const BIG_HTML =
  '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>SPA-FIXTURE-INDEX</title></head><body>' +
  '<div id="root">SPA-FIXTURE-INDEX</div>' +
  '<p>محتوای آزمایشی برای فشرده‌سازی پاسخ‌های متنی سرور.</p>'.repeat(80) +
  '</body></html>';
const BIG_JS = `/* SPA-FIXTURE-ASSET */\n${Array.from(
  { length: 90 },
  (_, i) => `export const value${i} = ${i} * 2; // filler line for the compression test fixture ${i}`,
).join('\n')}\n`;
const BIG_CSS = Array.from(
  { length: 90 },
  (_, i) => `.rule-${i} { color: #123456; margin: 0 ${i}px; padding: ${i}px; }`,
).join('\n');
// ~420 KB: larger than the stream/Z_SYNC high-water marks, so `express.static` -> `send`
// pauses and resumes its fs read stream (regression guard for backpressure bridging).
const LARGE_JS = Array.from(
  { length: 6000 },
  (_, i) => `export const chunk${i} = "line ${i} ${'ابج'.repeat(3)} ${(i * 7919) % 100003}";`,
).join('\n');
const TINY_TXT = 'small text file';
const BINARY_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from(Array.from({ length: 2048 }, (_, i) => (i * 131 + 17) % 256)),
]);
const BIG_JSON_ITEMS = Array.from({ length: 60 }, (_, i) => ({
  id: i,
  title: `رویداد شماره ${i}`,
  description: 'توضیحات آزمایشی برای فشرده‌سازی پاسخ',
}));

interface Fixture {
  root: string;
  dist: string;
}

let fixture: Fixture;

function makeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'campus-event-compression-'));
  const dist = join(root, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), BIG_HTML);
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), BIG_JS);
  writeFileSync(join(dist, 'assets', 'large-abc123.js'), LARGE_JS);
  writeFileSync(join(dist, 'assets', 'app-abc123.css'), BIG_CSS);
  writeFileSync(join(dist, 'assets', 'logo.png'), BINARY_PNG);
  writeFileSync(join(dist, 'tiny.txt'), TINY_TXT);
  return { root, dist };
}

function productionConfig(): Config {
  return loadConfig({ NODE_ENV: 'production', DATABASE_PATH: ':memory:', APP_ORIGIN: ORIGIN });
}

function mountRoutes(api: Router): void {
  api.get('/big', (_req, res) => {
    res.status(200).json({ items: BIG_JSON_ITEMS });
  });
  api.get('/small', (_req, res) => {
    res.status(200).json({ ok: true });
  });
  api.get('/pre-encoded', (_req, res) => {
    res.setHeader('Content-Encoding', 'identity');
    res.status(200).json({ items: BIG_JSON_ITEMS });
  });
}

function buildApp(): Express {
  return createApp(productionConfig(), {
    webDistDir: fixture.dist,
    logger: silentLogger,
    mount: mountRoutes,
  });
}

interface RawResponse {
  status: number;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

function rawRequest(
  port: number,
  path: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpGet(
      {
        host: '127.0.0.1',
        port,
        path,
        method: options.method ?? 'GET',
        headers: { connection: 'close', ...options.headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
        );
      },
    );
    req.on('error', reject);
  });
}

async function withServer<T>(fn: (port: number) => Promise<T>): Promise<T> {
  const app = buildApp();
  const server: Server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('server has no port');
    return await fn(address.port);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function varyIncludesAcceptEncoding(headers: IncomingMessage['headers']): boolean {
  const vary = headers.vary;
  const value = Array.isArray(vary) ? vary.join(',') : (vary ?? '');
  return value
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .includes('accept-encoding');
}

function expectSecurityHeaders(headers: IncomingMessage['headers']): void {
  expect(headers['content-security-policy']).toBe(CSP_POLICY);
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['permissions-policy']).toBe(PERMISSIONS_POLICY);
  expect(headers['strict-transport-security']).toBe(HSTS_VALUE);
  expect(headers['x-powered-by']).toBeUndefined();
}

beforeAll(() => {
  fixture = makeFixture();
});

afterAll(() => {
  rmSync(fixture.root, { recursive: true, force: true });
});

describe('pickContentEncoding negotiation', () => {
  it('honours q-values, wildcard, identity and missing headers @R48', () => {
    expect(pickContentEncoding(undefined)).toBeNull();
    expect(pickContentEncoding('')).toBeNull();
    expect(pickContentEncoding('identity')).toBeNull();
    expect(pickContentEncoding('deflate')).toBeNull();
    expect(pickContentEncoding('gzip;q=0, br;q=0')).toBeNull();
    expect(pickContentEncoding('gzip')).toBe('gzip');
    expect(pickContentEncoding('GZIP')).toBe('gzip');
    expect(pickContentEncoding('x-gzip')).toBe('gzip');
    expect(pickContentEncoding('gzip, deflate, br')).toBe('br');
    expect(pickContentEncoding('gzip, deflate')).toBe('gzip');
    expect(pickContentEncoding('br')).toBe('br');
    expect(pickContentEncoding('br;q=0.5, gzip;q=0.9')).toBe('gzip');
    expect(pickContentEncoding('br;q=0.8, gzip;q=0.8')).toBe('br');
    expect(pickContentEncoding('gzip;q=0, br')).toBe('br');
    expect(pickContentEncoding('br;q=0, gzip')).toBe('gzip');
    expect(pickContentEncoding('*')).toBe('br');
    expect(pickContentEncoding('gzip, *;q=0.5')).toBe('gzip');
    expect(pickContentEncoding(['gzip', 'br;q=0.1'])).toBe('gzip');
  });
});

describe('response compression (gzip / brotli) @R48 @R45', () => {
  it('gzip-compresses SPA HTML, JS and CSS assets and JSON while preserving headers', async () => {
    await withServer(async (port) => {
      const gzip = { 'accept-encoding': 'gzip' };

      const html = await rawRequest(port, '/', { headers: gzip });
      expect(html.status).toBe(200);
      expect(html.headers['content-encoding']).toBe('gzip');
      expect(varyIncludesAcceptEncoding(html.headers)).toBe(true);
      expect(html.headers['content-type']).toMatch(/^text\/html/);
      expect(html.headers['cache-control']).toBe('no-cache');
      expect(html.headers['content-length']).toBeUndefined();
      expectSecurityHeaders(html.headers);
      expect(html.body.byteLength).toBeLessThan(Buffer.byteLength(BIG_HTML));
      expect(gunzipSync(html.body).toString('utf8')).toBe(BIG_HTML);

      const js = await rawRequest(port, '/assets/app-abc123.js', { headers: gzip });
      expect(js.status).toBe(200);
      expect(js.headers['content-encoding']).toBe('gzip');
      expect(varyIncludesAcceptEncoding(js.headers)).toBe(true);
      expect(js.headers['content-type']).toMatch(/javascript/);
      expect(js.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expectSecurityHeaders(js.headers);
      expect(js.body.byteLength).toBeLessThan(Buffer.byteLength(BIG_JS));
      expect(gunzipSync(js.body).toString('utf8')).toBe(BIG_JS);

      const css = await rawRequest(port, '/assets/app-abc123.css', { headers: gzip });
      expect(css.status).toBe(200);
      expect(css.headers['content-encoding']).toBe('gzip');
      expect(css.headers['content-type']).toMatch(/^text\/css/);
      expect(css.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(gunzipSync(css.body).toString('utf8')).toBe(BIG_CSS);

      const json = await rawRequest(port, '/api/big', { headers: gzip });
      expect(json.status).toBe(200);
      expect(json.headers['content-encoding']).toBe('gzip');
      expect(varyIncludesAcceptEncoding(json.headers)).toBe(true);
      expect(json.headers['content-type']).toMatch(/^application\/json/);
      expect(json.headers['cache-control']).toBe('no-store');
      expectSecurityHeaders(json.headers);
      expect(JSON.parse(gunzipSync(json.body).toString('utf8'))).toEqual({ items: BIG_JSON_ITEMS });
    });
  });

  it('streams large static files to completion under gzip and brotli (backpressure)', { timeout: 20_000 }, async () => {
    await withServer(async (port) => {
      for (const encoding of ['gzip', 'br'] as const) {
        const res = await rawRequest(port, '/assets/large-abc123.js', {
          headers: { 'accept-encoding': encoding },
        });
        expect(res.status, encoding).toBe(200);
        expect(res.headers['content-encoding'], encoding).toBe(encoding);
        expect(res.headers['cache-control'], encoding).toBe('public, max-age=31536000, immutable');
        expect(res.body.byteLength, encoding).toBeLessThan(Buffer.byteLength(LARGE_JS) / 4);
        const decoded = encoding === 'gzip' ? gunzipSync(res.body) : brotliDecompressSync(res.body);
        expect(decoded.toString('utf8'), encoding).toBe(LARGE_JS);
      }
      const identity = await rawRequest(port, '/assets/large-abc123.js');
      expect(identity.headers['content-encoding']).toBeUndefined();
      expect(identity.body.toString('utf8')).toBe(LARGE_JS);
    });
  });

  it('prefers brotli when accepted and falls back to gzip by q-value', async () => {
    await withServer(async (port) => {
      const br = await rawRequest(port, '/assets/app-abc123.js', { headers: { 'accept-encoding': 'br' } });
      expect(br.status).toBe(200);
      expect(br.headers['content-encoding']).toBe('br');
      expect(varyIncludesAcceptEncoding(br.headers)).toBe(true);
      expect(brotliDecompressSync(br.body).toString('utf8')).toBe(BIG_JS);

      const htmlBr = await rawRequest(port, '/', { headers: { 'accept-encoding': 'gzip, deflate, br' } });
      expect(htmlBr.headers['content-encoding']).toBe('br');
      expect(brotliDecompressSync(htmlBr.body).toString('utf8')).toBe(BIG_HTML);

      const jsonBr = await rawRequest(port, '/api/big', { headers: { 'accept-encoding': 'gzip, br' } });
      expect(jsonBr.headers['content-encoding']).toBe('br');
      expect(JSON.parse(brotliDecompressSync(jsonBr.body).toString('utf8'))).toEqual({ items: BIG_JSON_ITEMS });

      const preferGzip = await rawRequest(port, '/api/big', {
        headers: { 'accept-encoding': 'br;q=0.4, gzip;q=0.9' },
      });
      expect(preferGzip.headers['content-encoding']).toBe('gzip');
    });
  });

  it('sends identity when Accept-Encoding is missing, identity-only, or both codings are q=0', async () => {
    await withServer(async (port) => {
      const identityCases: Array<Record<string, string>> = [
        {},
        { 'accept-encoding': 'identity' },
        { 'accept-encoding': 'gzip;q=0, br;q=0' },
        { 'accept-encoding': 'deflate' },
      ];
      for (const headers of identityCases) {
        const html = await rawRequest(port, '/', { headers });
        expect(html.status, JSON.stringify(headers)).toBe(200);
        expect(html.headers['content-encoding'], JSON.stringify(headers)).toBeUndefined();
        expect(html.body.toString('utf8'), JSON.stringify(headers)).toBe(BIG_HTML);
        // Compressible responses always advertise the negotiation for caches/proxies.
        expect(varyIncludesAcceptEncoding(html.headers), JSON.stringify(headers)).toBe(true);
        expectSecurityHeaders(html.headers);
      }

      // Non-negotiated responses still carry the exact Content-Length.
      const plain = await rawRequest(port, '/assets/app-abc123.js');
      expect(plain.headers['content-encoding']).toBeUndefined();
      expect(Number(plain.headers['content-length'])).toBe(Buffer.byteLength(BIG_JS));
      expect(plain.body.toString('utf8')).toBe(BIG_JS);
    });
  });

  it('skips small bodies (< 1 KB), non-compressible types and pre-encoded responses', async () => {
    await withServer(async (port) => {
      const gzip = { 'accept-encoding': 'gzip, br' };

      const small = await rawRequest(port, '/api/small', { headers: gzip });
      expect(small.status).toBe(200);
      expect(small.headers['content-encoding']).toBeUndefined();
      expect(JSON.parse(small.body.toString('utf8'))).toEqual({ ok: true });
      expect(varyIncludesAcceptEncoding(small.headers)).toBe(true);
      expect(small.headers['cache-control']).toBe('no-store');

      const health = await rawRequest(port, '/api/health', { headers: gzip });
      expect(health.status).toBe(200);
      expect(health.headers['content-encoding']).toBeUndefined();
      expect(JSON.parse(health.body.toString('utf8'))).toMatchObject({ status: 'ok' });

      const tiny = await rawRequest(port, '/tiny.txt', { headers: gzip });
      expect(tiny.status).toBe(200);
      expect(tiny.headers['content-encoding']).toBeUndefined();
      expect(tiny.body.toString('utf8')).toBe(TINY_TXT);

      const png = await rawRequest(port, '/assets/logo.png', { headers: gzip });
      expect(png.status).toBe(200);
      expect(png.headers['content-encoding']).toBeUndefined();
      expect(png.headers['content-type']).toMatch(/^image\/png/);
      expect(png.headers.vary).toBeUndefined(); // non-compressible types are not negotiated
      expect(png.body.equals(BINARY_PNG)).toBe(true);

      const preEncoded = await rawRequest(port, '/api/pre-encoded', { headers: gzip });
      expect(preEncoded.status).toBe(200);
      expect(preEncoded.headers['content-encoding']).toBe('identity');
      // Compressible JSON still advertises the negotiation even when pre-encoded by the route.
      expect(varyIncludesAcceptEncoding(preEncoded.headers)).toBe(true);
      const raw = preEncoded.body.toString('utf8');
      expect(raw.includes('رویداد شماره 0')).toBe(true);
      expect(JSON.parse(raw)).toEqual({ items: BIG_JSON_ITEMS });
    });
  });

  it('HEAD returns headers without a body and is never compressed; Range requests stay identity', async () => {
    await withServer(async (port) => {
      const head = await rawRequest(port, '/', { method: 'HEAD', headers: { 'accept-encoding': 'gzip, br' } });
      expect(head.status).toBe(200);
      expect(head.headers['content-encoding']).toBeUndefined();
      expect(Number(head.headers['content-length'])).toBe(Buffer.byteLength(BIG_HTML));
      expect(head.body.byteLength).toBe(0);
      expect(varyIncludesAcceptEncoding(head.headers)).toBe(true);
      expectSecurityHeaders(head.headers);

      const headJs = await rawRequest(port, '/assets/app-abc123.js', {
        method: 'HEAD',
        headers: { 'accept-encoding': 'gzip' },
      });
      expect(headJs.status).toBe(200);
      expect(headJs.headers['content-encoding']).toBeUndefined();
      expect(Number(headJs.headers['content-length'])).toBe(Buffer.byteLength(BIG_JS));
      expect(headJs.body.byteLength).toBe(0);

      const range = await rawRequest(port, '/assets/app-abc123.js', {
        headers: { 'accept-encoding': 'gzip', range: 'bytes=0-99' },
      });
      expect(range.status).toBe(206);
      expect(range.headers['content-encoding']).toBeUndefined();
      expect(varyIncludesAcceptEncoding(range.headers)).toBe(true);
      expect(range.body.byteLength).toBe(100);
      expect(range.body.toString('utf8')).toBe(Buffer.from(BIG_JS).subarray(0, 100).toString('utf8'));
    });
  });

  it('keeps weak ETag + conditional GET 304 working across compressed and identity requests', async () => {
    await withServer(async (port) => {
      for (const path of ['/assets/app-abc123.js', '/']) {
        const first = await rawRequest(port, path, { headers: { 'accept-encoding': 'gzip' } });
        expect(first.status, path).toBe(200);
        expect(first.headers['content-encoding'], path).toBe('gzip');
        const etag = first.headers.etag;
        expect(typeof etag, path).toBe('string');
        expect(etag, path).toMatch(/^W\//);

        const notModified = await rawRequest(port, path, {
          headers: { 'accept-encoding': 'gzip', 'if-none-match': etag as string },
        });
        expect(notModified.status, path).toBe(304);
        expect(notModified.body.byteLength, path).toBe(0);
        expect(notModified.headers['content-encoding'], path).toBeUndefined();
        expect(notModified.headers.etag, path).toBe(etag);
        // SEC-01: a 304 still advertises the encoding negotiation to caches.
        expect(varyIncludesAcceptEncoding(notModified.headers), path).toBe(true);

        // The same ETag negotiates an identity representation too (304 stays consistent).
        const identityNotModified = await rawRequest(port, path, {
          headers: { 'if-none-match': etag as string },
        });
        expect(identityNotModified.status, path).toBe(304);
        expect(identityNotModified.body.byteLength, path).toBe(0);
        expect(varyIncludesAcceptEncoding(identityNotModified.headers), path).toBe(true);

        const again = await rawRequest(port, path, { headers: { 'accept-encoding': 'br' } });
        expect(again.status, path).toBe(200);
        expect(again.headers['content-encoding'], path).toBe('br');
        expect(again.headers.etag, path).toBe(etag);
      }
    });
  });

  it('supertest clients that auto-decompress still receive the exact JSON and error envelopes', async () => {
    const app = buildApp();

    // superagent sends `Accept-Encoding: gzip, deflate` by default and transparently decompresses.
    const big = await request(app).get('/api/big');
    expect(big.status).toBe(200);
    expect(big.headers['content-encoding']).toBe('gzip');
    expect(big.headers['cache-control']).toBe('no-store');
    expect(big.body).toEqual({ items: BIG_JSON_ITEMS });

    const brRequest = await request(app).get('/api/big').set('Accept-Encoding', 'br');
    expect(brRequest.status).toBe(200);
    expect(brRequest.headers['content-encoding']).toBe('br');
    expect(brRequest.body).toEqual({ items: BIG_JSON_ITEMS });

    const identity = await request(app).get('/api/big').set('Accept-Encoding', 'identity');
    expect(identity.status).toBe(200);
    expect(identity.headers['content-encoding']).toBeUndefined();
    expect(identity.body).toEqual({ items: BIG_JSON_ITEMS });

    const notFound = await request(app).get('/api/does-not-exist');
    expect(notFound.status).toBe(404);
    expect(notFound.headers['content-security-policy']).toBe(CSP_POLICY);
    expect(notFound.headers['cache-control']).toBe('no-store');
    expect((notFound.body as { error: { code: string } }).error.code).toBe('NOT_FOUND');
  });
});
