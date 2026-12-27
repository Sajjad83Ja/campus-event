// Concurrency tests for the B2 holds module (@R16, @R17, @R19; specs/001/test-strategy.md §5).
// Real app (`createApp`) on a temp-file SQLite DB in WAL mode, with an injected clock.
//
// Headline race: 10 seats × 110 distinct authenticated users = 1100 POST /api/holds fired in ONE
// Promise.all batch (all requests in flight simultaneously, 110 competing requests per seat) over
// pre-connected HTTP keep-alive sockets (Windows loopback refuses >~50 connect() calls per tick).
// Per seat: exactly one 201 and 109 × 409 SEAT_UNAVAILABLE naming the seat label; zero 5xx; I1–I5
// clean. The DB-level UNIQUE backstop (I1) is asserted directly with SQL. A separate @R19 test
// advances the clock past HOLD_TTL_SECONDS to verify lazy expiry + a second concurrent batch.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import {
  Agent,
  request as httpRequest,
  type ClientRequestArgs,
  type IncomingMessage,
  type Server,
} from 'node:http';
import { connect as netConnect, type Socket as NetSocket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/api/app';
import { hashPassword } from '../../../src/api/auth/passwords';
import { createSession } from '../../../src/api/auth/sessions';
import { loadConfig, type Config } from '../../../src/api/config';
import { openDatabase, type Db } from '../../../src/api/db/connection';
import { checkInvariants } from '../../../src/api/db/invariants';
import { applySchema } from '../../../src/api/db/schema';
import { runSweep } from '../../../src/api/modules/expiry/sweep';

const ORIGIN = 'http://localhost:5173';
const NOW_MS = Date.UTC(2030, 0, 1, 10, 0, 0); // future vs SQLite real-time `now` (I5)
const TTL_MS = 600_000;
const CSRF_TOKEN = 'concurrency-csrf-token-1234567890';
const SEATS = 10;
const COMPETING_USERS = 110;

interface ConcurrencyContext {
  dir: string;
  dbPath: string;
  db: Db;
  cfg: Config;
  server: Server;
  port: number;
  clock: { now: () => number; advance(ms: number): void };
  cleanup(): Promise<void>;
}

const contexts: ConcurrencyContext[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    const ctx = contexts.pop();
    if (ctx) await ctx.cleanup();
  }
});

interface ErrorBody {
  error: { code: string; message: string; details?: { conflicts?: string[] } };
}

interface HoldBody {
  id: string;
  status: string;
  seats: Array<{ id: string; label: string; status: string }>;
}

interface CheckoutBody {
  order: { id: string; status: string };
  deadlineAt: string;
}

interface AuthUser {
  userId: string;
  sid: string;
}

/** Seeds `count` distinct student users with real sessions (direct inserts; passwords unused). */
function seedUsers(db: Db, cfg: Config, now: () => number, count: number, indexOffset = 0): AuthUser[] {
  const passwordHash = hashPassword('Passw0rd!', 4);
  const createdAt = new Date(now()).toISOString();
  const users: AuthUser[] = [];
  for (let i = 0; i < count; i += 1) {
    const index = indexOffset + i;
    const userId = randomUUID();
    db.run(
      "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'student', ?)",
      userId,
      `دانشجوی ${index}`,
      `racer-${index}-${userId.slice(0, 8)}@campus.edu`,
      passwordHash,
      createdAt,
    );
    const sid = createSession(db, userId, cfg, now);
    users.push({ userId, sid });
  }
  return users;
}

function seedEvent(db: Db, seatCount: number): { eventId: string; seats: Array<{ id: string; label: string }> } {
  const eventId = randomUUID();
  db.run(
    `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
     VALUES (?, ?, '', ?, ?, ?, 100000, 'published', 1, ?, ?, ?)`,
    eventId,
    'رویداد هم‌زمانی',
    'سالن هم‌زمانی',
    '2030-01-02T12:00:00.000Z',
    '2030-01-02T15:00:00.000Z',
    seatCount,
    '2030-01-01T00:00:00.000Z',
    '2030-01-01T00:00:00.000Z',
  );
  const seats: Array<{ id: string; label: string }> = [];
  for (let n = 1; n <= seatCount; n += 1) {
    const seatId = randomUUID();
    const label = `A-${n}`;
    db.run(
      "INSERT INTO seats (id, event_id, row_label, seat_number, label, status) VALUES (?, ?, 'A', ?, ?, 'available')",
      seatId,
      eventId,
      n,
      label,
    );
    seats.push({ id: seatId, label });
  }
  return { eventId, seats };
}

async function createContext(): Promise<ConcurrencyContext> {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-concurrency-'));
  const dbPath = join(dir, 'test.db');
  const db = openDatabase(dbPath);
  applySchema(db);
  const cfg = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: ORIGIN,
    DATABASE_PATH: dbPath,
    HOLD_LIMIT: '100', // isolate the race from the per-user hold limit (tested in holds.test.ts)
    HOLD_TTL_SECONDS: String(TTL_MS / 1000),
  });
  let current = NOW_MS;
  const clock = {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
  const app = createApp(cfg, { db, now: clock.now });
  const server = await new Promise<Server>((resolve, reject) => {
    const s = app.listen({ port: 0, host: '127.0.0.1' }, () => resolve(s));
    s.on('error', reject);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected a TCP server address');
  const ctx: ConcurrencyContext = {
    dir,
    dbPath,
    db,
    cfg,
    server,
    port: address.port,
    clock,
    async cleanup() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      try {
        db.close();
      } catch {
        // already closed
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
  contexts.push(ctx);
  return ctx;
}

function postHold(server: Server, user: AuthUser, body: object): request.Test {
  return request(server)
    .post('/api/holds')
    .set('Origin', ORIGIN)
    .set('Cookie', `sid=${user.sid}; csrf=${CSRF_TOKEN}`)
    .set('X-CSRF-Token', CSRF_TOKEN)
    .send(body);
}

function checkout(server: Server, user: AuthUser, holdId: string): request.Test {
  return request(server)
    .post(`/api/holds/${holdId}/checkout`)
    .set('Origin', ORIGIN)
    .set('Cookie', `sid=${user.sid}; csrf=${CSRF_TOKEN}`)
    .set('X-CSRF-Token', CSRF_TOKEN);
}

interface SeatTally {
  created: number;
  conflict: number;
}

interface RawResponse {
  status: number;
  body: unknown;
  text: string;
}

/**
 * Pre-opens `count` TCP sockets to the listening server in small waves. On Windows, a single tick
 * of >~50 connect() calls overflows the loopback accept queue (ECONNREFUSED), so connections are
 * established in waves of 10. The connected sockets are then handed to a keep-alive Agent so the
 * race batch can write all requests in one tick over already-accepted connections.
 */
async function preconnectSockets(port: number, count: number): Promise<NetSocket[]> {
  const sockets: NetSocket[] = [];
  const waveSize = 10;
  for (let opened = 0; opened < count; opened += waveSize) {
    const size = Math.min(waveSize, count - opened);
    const wave = await Promise.all(
      Array.from({ length: size }, () =>
        new Promise<NetSocket | null>((resolve) => {
          const sock = netConnect({ host: '127.0.0.1', port });
          sock.once('connect', () => {
            sock.on('error', () => {
              // Surfaced through the HTTP request error instead of crashing the process.
            });
            resolve(sock);
          });
          sock.once('error', () => resolve(null));
        }),
      ),
    );
    for (const sock of wave) {
      if (sock !== null) sockets.push(sock);
    }
  }
  if (sockets.length !== count) {
    for (const sock of sockets) sock.destroy();
    throw new Error(`preconnect failed: opened ${sockets.length}/${count} sockets`);
  }
  return sockets;
}

/** Hands out pre-connected sockets synchronously so every request is written in the same tick. */
class PreconnectedAgent extends Agent {
  private readonly pool: NetSocket[];

  constructor(pool: NetSocket[]) {
    super({ keepAlive: true, maxSockets: pool.length, maxFreeSockets: pool.length });
    this.pool = pool;
  }

  override createConnection(
    options: ClientRequestArgs,
    callback?: (err: Error | null, stream: Duplex) => void,
  ): Duplex | null | undefined {
    const sock = this.pool.pop();
    if (sock !== undefined) {
      if (callback) {
        callback(null, sock);
        return undefined;
      }
      return sock;
    }
    return super.createConnection(options, callback);
  }
}

function postHoldRaw(agent: Agent, port: number, user: AuthUser, body: object): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/api/holds',
        agent,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          Origin: ORIGIN,
          Cookie: `sid=${user.sid}; csrf=${CSRF_TOKEN}`,
          'X-CSRF-Token': CSRF_TOKEN,
        },
      },
      (res: IncomingMessage) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown = null;
          try {
            parsed = JSON.parse(text) as unknown;
          } catch {
            parsed = null;
          }
          resolve({ status: res.statusCode ?? 0, body: parsed, text });
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

/**
 * Fires seats × users POST /api/holds in ONE batch (all requests started in the same tick over
 * pre-connected sockets) and asserts the race outcome: exactly one 201 per seat, every other
 * request 409 SEAT_UNAVAILABLE naming that seat's label, zero other statuses. Returns the winning
 * hold id per seat label.
 */
async function fireRaceBatch(
  ctx: ConcurrencyContext,
  users: AuthUser[],
  eventId: string,
  seats: Array<{ id: string; label: string }>,
): Promise<{ winners: Map<string, { holdId: string; user: AuthUser }>; created: number; conflicts: number }> {
  const { db, port } = ctx;
  const plan: Array<{ seat: { id: string; label: string }; user: AuthUser }> = [];
  for (const seat of seats) {
    for (const user of users) plan.push({ seat, user });
  }

  // One pre-connected socket per request, then start every request in the same tick so all
  // seats × users requests are in flight simultaneously over HTTP.
  const sockets = await preconnectSockets(port, plan.length);
  const agent = new PreconnectedAgent(sockets);
  let settled: PromiseSettledResult<RawResponse>[];
  try {
    const requests = plan.map(({ seat, user }) => postHoldRaw(agent, port, user, { eventId, seatIds: [seat.id] }));
    settled = await Promise.allSettled(requests);
  } finally {
    agent.destroy();
    for (const sock of sockets) sock.destroy();
  }

  const perSeat = new Map<string, SeatTally>(seats.map((seat) => [seat.label, { created: 0, conflict: 0 }]));
  const winners = new Map<string, { holdId: string; user: AuthUser }>();
  const winningHoldIds = new Set<string>();
  const unexpected: string[] = [];

  for (let i = 0; i < settled.length; i += 1) {
    const outcome = settled[i];
    const entry = plan[i];
    if (entry === undefined) throw new Error('plan/result mismatch');
    const tally = perSeat.get(entry.seat.label);
    if (tally === undefined) throw new Error('missing seat tally');
    if (outcome === undefined || outcome.status === 'rejected') {
      unexpected.push(`rejected: ${String(outcome?.status === 'rejected' ? outcome.reason : 'missing')}`);
      continue;
    }
    const res = outcome.value;
    if (res.status === 201) {
      tally.created += 1;
      const body = res.body as HoldBody;
      expect(body.status).toBe('active');
      expect(body.seats).toHaveLength(1);
      expect(body.seats[0]?.id).toBe(entry.seat.id);
      expect(body.seats[0]?.status).toBe('held');
      expect(winningHoldIds.has(body.id)).toBe(false);
      winningHoldIds.add(body.id);
      winners.set(entry.seat.label, { holdId: body.id, user: entry.user });
    } else if (res.status === 409) {
      tally.conflict += 1;
      const body = res.body as ErrorBody;
      expect(body.error.code).toBe('SEAT_UNAVAILABLE');
      expect(body.error.details?.conflicts).toEqual([entry.seat.label]);
    } else {
      unexpected.push(`${res.status} ${res.text}`);
    }
  }

  expect(unexpected).toEqual([]);
  for (const seat of seats) {
    expect(perSeat.get(seat.label)).toEqual({ created: 1, conflict: users.length - 1 });
    const activeClaims = db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM hold_seats WHERE event_id = ? AND seat_id = ? AND active = 1',
      eventId,
      seat.id,
    );
    expect(activeClaims?.n).toBe(1);
    const seatStatus = db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seat.id);
    expect(seatStatus?.status).toBe('held');
  }
  expect(winningHoldIds.size).toBe(seats.length);
  expect(winners.size).toBe(seats.length);

  return { winners, created: seats.length, conflicts: seats.length * (users.length - 1) };
}

describe('concurrent seat claims @R16 @R17 @R19', () => {
  it(
    '@R16 @R17 10 seats × 110 distinct users in one parallel batch: exactly one 201 per seat, 109 × 409, zero 5xx, invariants clean',
    async () => {
      const ctx = await createContext();
      const { db, server, cfg, clock } = ctx;
      expect(db.get<{ journal_mode: string }>('PRAGMA journal_mode')?.journal_mode.toLowerCase()).toBe('wal');

      const users = seedUsers(db, cfg, clock.now, COMPETING_USERS);
      const { eventId, seats } = seedEvent(db, SEATS);
      expect(seats).toHaveLength(SEATS);

      // 10 seats × 110 distinct authenticated users = 1100 requests in ONE batch (110 per seat).
      const { created, conflicts } = await fireRaceBatch(ctx, users, eventId, seats);
      expect(created).toBe(SEATS);
      expect(conflicts).toBe(SEATS * (COMPETING_USERS - 1)); // 10 × 109 = 1090

      // Losers hold nothing: exactly SEATS holds and SEATS active claims exist in the whole DB.
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM holds')?.n).toBe(SEATS);
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM hold_seats WHERE active = 1')?.n).toBe(SEATS);
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM orders')?.n).toBe(0);

      // I1–I5 clean.
      expect(checkInvariants(db)).toEqual([]);

      // DB backstop (I1): a direct second active hold_seats row for the same seat raises UNIQUE.
      const heldSeat = seats[0];
      if (heldSeat === undefined) throw new Error('no seat fixture');
      const activeClaim = db.get<{ hold_id: string }>(
        'SELECT hold_id FROM hold_seats WHERE event_id = ? AND seat_id = ? AND active = 1',
        eventId,
        heldSeat.id,
      );
      if (activeClaim === undefined) throw new Error('expected an active claim on seat A-1');
      const activeHold = db.get<{ user_id: string }>('SELECT user_id FROM holds WHERE id = ?', activeClaim.hold_id);
      if (activeHold === undefined) throw new Error('active hold row missing');
      const secondHoldId = randomUUID();
      db.run(
        "INSERT INTO holds (id, user_id, event_id, status, expires_at, created_at, updated_at) VALUES (?, ?, ?, 'released', ?, ?, ?)",
        secondHoldId,
        activeHold.user_id,
        eventId,
        new Date(clock.now() + TTL_MS).toISOString(),
        new Date(clock.now()).toISOString(),
        new Date(clock.now()).toISOString(),
      );
      let backstopError: unknown;
      try {
        db.run(
          'INSERT INTO hold_seats (hold_id, seat_id, event_id, active) VALUES (?, ?, ?, 1)',
          secondHoldId,
          heldSeat.id,
          eventId,
        );
      } catch (err) {
        backstopError = err;
      }
      expect(backstopError).toBeInstanceOf(Error);
      expect((backstopError as { code?: string }).code).toBe('SEAT_UNAVAILABLE');
      expect(String((backstopError as { cause?: unknown }).cause)).toContain('UNIQUE constraint failed');
      expect(
        db.get<{ n: number }>('SELECT COUNT(*) AS n FROM hold_seats WHERE hold_id = ?', secondHoldId)?.n,
      ).toBe(0);
      expect(checkInvariants(db)).toEqual([]);

      // Final sweep (R19): expire the batch's holds, free every seat, invariants still clean.
      clock.advance(TTL_MS + 1_000);
      const swept = runSweep(db, cfg, clock.now());
      expect(swept.expiredHolds).toBe(SEATS);
      expect(
        db.get<{ n: number }>("SELECT COUNT(*) AS n FROM seats WHERE event_id = ? AND status = 'available'", eventId)?.n,
      ).toBe(SEATS);
      expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM holds WHERE status = 'active'")?.n).toBe(0);
      expect(checkInvariants(db)).toEqual([]);
      // Sanity: the server is still healthy after the batch.
      const health = await request(server).get('/api/health');
      expect(health.status).toBe(200);
    },
    90_000,
  );

  it(
    '@R19 after the TTL passes, lazy expiry frees every seat and a second concurrent batch has exactly one 201 per seat again',
    async () => {
      const ctx = await createContext();
      const { db, server, cfg, clock } = ctx;
      const users = seedUsers(db, cfg, clock.now, 20);
      const { eventId, seats } = seedEvent(db, SEATS);

      // Batch 1: 10 seats × 20 users, one 201 per seat.
      const first = await fireRaceBatch(ctx, users, eventId, seats);
      expect(first.created).toBe(SEATS);
      expect(first.conflicts).toBe(SEATS * 19);

      // Checkout one winning hold so its pending_payment order is also expired by lazy expiry.
      const winner = first.winners.get('A-1');
      if (winner === undefined) throw new Error('missing A-1 winner');
      const checkoutRes = await checkout(server, winner.user, winner.holdId);
      expect(checkoutRes.status).toBe(201);
      const orderId = (checkoutRes.body as CheckoutBody).order.id;

      // Advance past the hold TTL: the next batch's lazy expiry frees all seats and expires the order.
      clock.advance(TTL_MS + 1_000);
      const second = await fireRaceBatch(ctx, users, eventId, seats);
      expect(second.created).toBe(SEATS);
      expect(second.conflicts).toBe(SEATS * 19);

      const expiredCount = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM holds WHERE status = 'expired'")?.n;
      const activeCount = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM holds WHERE status = 'active'")?.n;
      expect(expiredCount).toBe(SEATS);
      expect(activeCount).toBe(SEATS);
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM hold_seats WHERE active = 1')?.n).toBe(SEATS);
      expect(db.get<{ status: string }>('SELECT status FROM orders WHERE id = ?', orderId)?.status).toBe('expired');
      expect(checkInvariants(db)).toEqual([]);

      // Final sweep expires the second batch's holds and frees every seat.
      clock.advance(TTL_MS + 1_000);
      const swept = runSweep(db, cfg, clock.now());
      expect(swept.expiredHolds).toBe(SEATS);
      expect(
        db.get<{ n: number }>("SELECT COUNT(*) AS n FROM seats WHERE event_id = ? AND status = 'available'", eventId)?.n,
      ).toBe(SEATS);
      expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM holds WHERE status = 'active'")?.n).toBe(0);
      expect(checkInvariants(db)).toEqual([]);
    },
    60_000,
  );

  it(
    '@R17 concurrent overlapping multi-seat requests are all-or-nothing: one winner, every loser holds nothing',
    async () => {
      const ctx = await createContext();
      const { db, cfg, server, clock } = ctx;
      const users = seedUsers(db, cfg, clock.now, 12, 100);
      const { eventId, seats } = seedEvent(db, 4);
      const requested = seats.slice(0, 2).map((seat) => seat.id);
      const untouched = seats.slice(2).map((seat) => seat.id);

      // 12 users race for the same two seats at once.
      const responses = await Promise.all(
        users.map((user) => postHold(server, user, { eventId, seatIds: requested })),
      );
      const statuses = responses.map((res) => res.status).sort((a, b) => a - b);
      expect(statuses.filter((status) => status === 201)).toHaveLength(1);
      expect(statuses.filter((status) => status === 409)).toHaveLength(11);
      expect(statuses.filter((status) => status >= 500)).toEqual([]);

      const winnerIndex = responses.findIndex((res) => res.status === 201);
      const winner = users[winnerIndex];
      if (winner === undefined) throw new Error('no winner');
      for (const [index, res] of responses.entries()) {
        if (index === winnerIndex) continue;
        const body = res.body as ErrorBody;
        expect(res.status).toBe(409);
        expect(body.error.code).toBe('SEAT_UNAVAILABLE');
        // Every conflict names one or both requested seats; no partial hold is left behind.
        expect(body.error.details?.conflicts?.length).toBeGreaterThanOrEqual(1);
        expect(body.error.details?.conflicts?.every((label) => label === 'A-1' || label === 'A-2')).toBe(true);
        const loser = users[index];
        if (loser === undefined) throw new Error('missing loser');
        expect(
          db.get<{ n: number }>('SELECT COUNT(*) AS n FROM holds WHERE user_id = ?', loser.userId)?.n,
        ).toBe(0);
      }

      // Both requested seats are held by the single winner; untouched seats stay available.
      for (const seatId of requested) {
        const row = db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seatId);
        expect(row?.status).toBe('held');
      }
      for (const seatId of untouched) {
        const row = db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seatId);
        expect(row?.status).toBe('available');
      }
      expect(
        db.get<{ n: number }>('SELECT COUNT(*) AS n FROM holds WHERE user_id = ?', winner.userId)?.n,
      ).toBe(1);
      expect(checkInvariants(db)).toEqual([]);
    },
    30_000,
  );
});
