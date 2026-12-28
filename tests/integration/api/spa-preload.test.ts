// Integration tests for the DEF-01 attempt-2 fix: `GET/HEAD /events/<uuid>` HTML carries the
// public event detail in a non-executable `<script type="application/json" id="event-preload">`
// data block so the LCP h1 does not wait behind the JS bundle download.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { buildBaseChain, createApp } from '../../../src/api/app';
import { loadConfig, type Config } from '../../../src/api/config';
import { openDatabase, type Db } from '../../../src/api/db/connection';
import { createLogger } from '../../../src/api/lib/logger';
import { CSP_POLICY, HSTS_VALUE } from '../../../src/api/middleware/security-headers';

const ORIGIN = 'http://localhost:3001';
const NOW_MS = Date.UTC(2026, 11, 27, 10, 0, 0);
const silentLogger = createLogger({ write: () => {} });

// Vite-shaped shell with > 1 KB of filler so the response passes the compression threshold.
const FILLER = `<!-- ${'spa-filler '.repeat(110)} -->`;
const SPA_INDEX =
  '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>SPA-FIXTURE-INDEX</title>' +
  FILLER +
  '<script type="module" crossorigin src="/assets/app-abc123.js"></script>' +
  '<link rel="stylesheet" crossorigin href="/assets/app-abc123.css"></head>' +
  '<body><div id="root">SPA-FIXTURE-INDEX</div></body></html>';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function makeFixture(indexHtml: string = SPA_INDEX): { dist: string } {
  const root = mkdtempSync(join(tmpdir(), 'campus-event-spa-preload-'));
  const dist = join(root, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), indexHtml);
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  return { dist };
}

interface Ctx {
  db: Db;
  app: Express;
  clock: { now: () => number; set: (ms: number) => void };
}

function createCtx(indexHtml: string = SPA_INDEX): Ctx {
  const fixture = makeFixture(indexHtml);
  const db = openDatabase(':memory:');
  cleanups.push(() => {
    if (db.isOpen) db.close();
  });
  let current = NOW_MS;
  const clock = { now: () => current, set: (ms: number) => { current = ms; } };
  const cfg: Config = loadConfig({
    NODE_ENV: 'production',
    DATABASE_PATH: ':memory:',
    APP_ORIGIN: ORIGIN,
  });
  const app = createApp(cfg, { db, now: clock.now, webDistDir: fixture.dist, logger: silentLogger });
  return { db, app, clock };
}

interface EventSeed {
  title?: string;
  description?: string;
  venue?: string;
  status?: 'draft' | 'published' | 'cancelled';
}

function insertEvent(db: Db, input: EventSeed = {}): string {
  const id = randomUUID();
  db.run(
    `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.title ?? 'Test Event',
    input.description ?? '',
    input.venue ?? 'Test Hall',
    '2027-01-10T12:00:00.000Z',
    '2027-01-10T15:00:00.000Z',
    120000,
    input.status ?? 'published',
    1,
    2,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z',
  );
  for (const [label, seatNumber] of [['A-1', 1], ['A-2', 2]] as const) {
    db.run(
      'INSERT INTO seats (id, event_id, row_label, seat_number, label, status) VALUES (?, ?, ?, ?, ?, ?)',
      randomUUID(),
      id,
      'A',
      seatNumber,
      label,
      'available',
    );
  }
  return id;
}

interface PreloadBlock {
  id: string;
  json: string;
  raw: string;
  index: number;
}

function findPreloads(html: string): PreloadBlock[] {
  const re =
    /<script type="application\/json" id="event-preload" data-event-id="([^"]*)">([\s\S]*?)<\/script>/g;
  const blocks: PreloadBlock[] = [];
  for (const match of html.matchAll(re)) {
    blocks.push({
      id: match[1] ?? '',
      json: match[2] ?? '',
      raw: match[0],
      index: match.index ?? 0,
    });
  }
  return blocks;
}

function varyHasAcceptEncoding(headers: Record<string, unknown>): boolean {
  const vary = headers.vary;
  const value = Array.isArray(vary) ? vary.join(',') : typeof vary === 'string' ? vary : '';
  return value
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .includes('accept-encoding');
}

describe('event detail preload in /events/<uuid> HTML', () => {
  it('inlines the same JSON as GET /api/events/:id before the module script, with CSP/Vary/compression', async () => {
    const { app, db } = createCtx();
    const id = insertEvent(db);

    const api = await request(app).get(`/api/events/${id}`);
    expect(api.status).toBe(200);

    const res = await request(app).get(`/events/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers['content-security-policy']).toBe(CSP_POLICY);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBe(HSTS_VALUE);
    expect(res.headers['x-powered-by']).toBeUndefined();
    // supertest negotiates gzip; the injected HTML is > 1 KB so the compression middleware encodes it.
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(varyHasAcceptEncoding(res.headers)).toBe(true);
    expect(typeof res.headers.etag).toBe('string');
    expect(res.headers.etag).toMatch(/^W\//);

    const blocks = findPreloads(res.text);
    expect(blocks).toHaveLength(1);
    const block = blocks[0]!;
    expect(block.id).toBe(id);
    expect(JSON.parse(block.json)).toEqual(api.body);
    // Placement: immediately before the first module script, rest of the shell byte-identical.
    expect(block.index + block.raw.length).toBe(res.text.indexOf('<script type="module"'));
    expect(res.text.replace(block.raw, '')).toBe(SPA_INDEX);

    // Trailing slash serves the same preload.
    const slash = await request(app).get(`/events/${id}/`);
    expect(slash.status).toBe(200);
    const slashBlocks = findPreloads(slash.text);
    expect(slashBlocks).toHaveLength(1);
    expect(slashBlocks[0]!.id).toBe(id);
    expect(JSON.parse(slashBlocks[0]!.json)).toEqual(api.body);

    // HEAD returns the injected headers without a body.
    const head = await request(app).head(`/events/${id}`);
    expect(head.status).toBe(200);
    expect(head.headers['content-type']).toMatch(/^text\/html/);
    expect(head.headers['cache-control']).toBe('no-cache');
    expect(head.headers['content-encoding']).toBeUndefined();
    expect(Number(head.headers['content-length'])).toBe(Buffer.byteLength(res.text));
    expect(head.headers.etag).toBe(res.headers.etag);
    expect(varyHasAcceptEncoding(head.headers)).toBe(true);
    expect(head.text ?? '').toBe('');
  });

  it('serves the unchanged shell for unknown ids, non-published events, non-UUID paths and other routes', async () => {
    const { app, db } = createCtx();
    const published = insertEvent(db);
    const draft = insertEvent(db, { status: 'draft' });
    const cancelled = insertEvent(db, { status: 'cancelled' });
    const paths = [
      `/events/${randomUUID()}`,
      `/events/${draft}`,
      `/events/${cancelled}`,
      '/events/not-a-uuid',
      `/events/${published}/extra`,
      '/',
      '/tickets',
    ];
    for (const path of paths) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers['content-type'], path).toMatch(/^text\/html/);
      expect(res.headers['cache-control'], path).toBe('no-cache');
      expect(res.text, path).toBe(SPA_INDEX);
      expect(res.text, path).not.toContain('event-preload');
    }
  });

  it('escapes </script>, <!--, &, <, > and U+2028/U+2029 in the data block and still parses identically', async () => {
    const { app, db } = createCtx();
    const title = '</script><script>alert(1)</script><!-- & -->';
    const venue = 'Hall & "Stage" <main> <!-- x -->';
    const description = 'line\u2028sep\u2029end & <b>bold</b>';
    const id = insertEvent(db, { title, venue, description });

    const res = await request(app).get(`/events/${id}`);
    expect(res.status).toBe(200);
    const blocks = findPreloads(res.text);
    expect(blocks).toHaveLength(1);
    const json = blocks[0]!.json;
    expect(json).not.toMatch(/[<>&\u2028\u2029]/);
    expect(json).toContain('\\u003c');
    expect(json).not.toContain('</script');

    const parsed = JSON.parse(json) as {
      id: string;
      title: string;
      venue: string;
      description: string;
    };
    expect(parsed.id).toBe(id);
    expect(parsed.title).toBe(title);
    expect(parsed.venue).toBe(venue);
    expect(parsed.description).toBe(description);
    expect(parsed).toEqual((await request(app).get(`/api/events/${id}`)).body);

    // Only the fixture's module script and the preload block have closing tags; no injected script tag.
    expect(res.text.match(/<\/script>/g)).toHaveLength(2);
    expect(res.text).not.toContain('<script>alert(1)');
    expect(res.text).not.toContain('<!-- & -->');
  });

  it('falls back to before </head> when no module script exists, else appends', async () => {
    const noModule =
      '<!doctype html><html><head><title>X</title></head><body><div id="root"></div></body></html>';
    const ctx1 = createCtx(noModule);
    const id1 = insertEvent(ctx1.db);
    const r1 = await request(ctx1.app).get(`/events/${id1}`);
    expect(r1.status).toBe(200);
    const b1 = findPreloads(r1.text);
    expect(b1).toHaveLength(1);
    expect(r1.text.replace(b1[0]!.raw, '')).toBe(noModule);
    expect(b1[0]!.index + b1[0]!.raw.length).toBe(r1.text.indexOf('</head>'));

    const noHead = '<!doctype html><html><body><div id="root">X</div></body></html>';
    const ctx2 = createCtx(noHead);
    const id2 = insertEvent(ctx2.db);
    const r2 = await request(ctx2.app).get(`/events/${id2}`);
    expect(r2.status).toBe(200);
    const b2 = findPreloads(r2.text);
    expect(b2).toHaveLength(1);
    expect(r2.text).toBe(noHead + b2[0]!.raw);
  });

  it('keeps conditional GET 304 working and changes the ETag when the injected JSON changes', async () => {
    const { app, db } = createCtx();
    const id = insertEvent(db, { title: 'Original Title' });

    const first = await request(app).get(`/events/${id}`);
    expect(first.status).toBe(200);
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^W\//);

    const cached = await request(app).get(`/events/${id}`).set('If-None-Match', etag);
    expect(cached.status).toBe(304);
    expect(cached.text ?? '').toBe('');
    expect(cached.headers.etag).toBe(etag);
    expect(cached.headers['cache-control']).toBe('no-cache');
    expect(varyHasAcceptEncoding(cached.headers)).toBe(true);

    db.run('UPDATE events SET title = ? WHERE id = ?', 'Updated Title', id);
    const changed = await request(app).get(`/events/${id}`).set('If-None-Match', etag);
    expect(changed.status).toBe(200);
    expect(changed.headers.etag).not.toBe(etag);
    const changedBlocks = findPreloads(changed.text);
    expect(changedBlocks).toHaveLength(1);
    expect(JSON.parse(changedBlocks[0]!.json)).toMatchObject({ title: 'Updated Title' });

    const updatedEtag = changed.headers.etag as string;
    const cachedAgain = await request(app).get(`/events/${id}`).set('If-None-Match', updatedEtag);
    expect(cachedAgain.status).toBe(304);
    expect(cachedAgain.headers.etag).toBe(updatedEtag);
  });

  it('skips injection when the SPA is mounted without an event loader (buildBaseChain spa only)', async () => {
    const fixture = makeFixture();
    const app = buildBaseChain(
      loadConfig({ NODE_ENV: 'test', DATABASE_PATH: ':memory:', APP_ORIGIN: ORIGIN }),
      { spa: { distDir: fixture.dist }, logger: silentLogger },
    );
    const res = await request(app).get(`/events/${randomUUID()}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.text).toBe(SPA_INDEX);
    expect(res.text).not.toContain('event-preload');
  });
});
