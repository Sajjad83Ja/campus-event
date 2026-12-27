// Concurrency tests for the B2 holds module (@R16, @R17, @R19).
// Real app (`createApp`) on a temp-file SQLite DB in WAL mode, with an injected clock.
// 10 seats × 20 competing authenticated users × 5 rounds = 100 competing POST /api/holds per seat
// (1000 requests total). Each round must produce exactly one 201 per seat and 409 SEAT_UNAVAILABLE
// for every other request, zero 5xx, no partial holds, and I1–I5 clean. Between rounds the clock is
// advanced past HOLD_TTL_SECONDS so lazy expiry frees the seats (R19) and the next round can race
// again. The DB-level UNIQUE backstop (I1) is asserted directly with SQL.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const USERS = 20;
const ROUNDS = 5;

interface ConcurrencyContext {
  dir: string;
  dbPath: string;
  db: Db;
  cfg: Config;
  server: Server;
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

interface AuthUser {
  userId: string;
  sid: string;
}

function seedUser(db: Db, index: number): string {
  const id = randomUUID();
  db.run(
    "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'student', ?)",
    id,
    `دانشجوی ${index}`,
    `racer-${index}-${id.slice(0, 8)}@campus.edu`,
    hashPassword('Passw0rd!', 4),
    new Date(NOW_MS).toISOString(),
  );
  return id;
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
    const s = app.listen(0, () => resolve(s));
    s.on('error', reject);
  });
  const ctx: ConcurrencyContext = {
    dir,
    dbPath,
    db,
    cfg,
    server,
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

describe('concurrent seat claims @R16 @R17 @R19', () => {
  it(
    '@R16 @R17 @R19 10 seats × 20 users × 5 rounds: exactly one 201 per seat per round, all others 409, zero 5xx, invariants clean',
    async () => {
      const ctx = await createContext();
      const { db, cfg, server, clock } = ctx;
      expect(db.get<{ journal_mode: string }>('PRAGMA journal_mode')?.journal_mode.toLowerCase()).toBe('wal');

      // 20 authenticated users with real sessions (session middleware resolves the sid cookie).
      const users: AuthUser[] = [];
      for (let i = 0; i < USERS; i += 1) {
        const userId = seedUser(db, i);
        const sid = createSession(db, userId, cfg, clock.now);
        users.push({ userId, sid });
      }
      const { eventId, seats } = seedEvent(db, SEATS);
      const seatById = new Map(seats.map((seat) => [seat.id, seat]));

      let created = 0;
      let conflicts = 0;
      const unexpected: string[] = [];

      for (let round = 0; round < ROUNDS; round += 1) {
        // 10 seats × 20 users = 200 parallel requests (20 competing requests per seat).
        const requests = seats.flatMap((seat) =>
          users.map((user) => postHold(server, user, { eventId, seatIds: [seat.id] })),
        );
        const responses = await Promise.all(requests);
        expect(responses).toHaveLength(SEATS * USERS);

        const perSeat = new Map<string, { created: number; conflict: number }>(
          seats.map((seat) => [seat.id, { created: 0, conflict: 0 }]),
        );
        const winningHoldIds = new Set<string>();

        for (let i = 0; i < responses.length; i += 1) {
          const res = responses[i];
          const seat = seats[Math.floor(i / USERS)];
          if (res === undefined || seat === undefined) throw new Error('response/seat mismatch');
          const tally = perSeat.get(seat.id);
          if (tally === undefined) throw new Error('missing seat tally');

          if (res.status === 201) {
            created += 1;
            tally.created += 1;
            const body = res.body as HoldBody;
            expect(body.status).toBe('active');
            expect(body.seats).toHaveLength(1);
            expect(body.seats[0]?.id).toBe(seat.id);
            expect(body.seats[0]?.status).toBe('held');
            expect(winningHoldIds.has(body.id)).toBe(false);
            winningHoldIds.add(body.id);
          } else if (res.status === 409) {
            conflicts += 1;
            tally.conflict += 1;
            const body = res.body as ErrorBody;
            expect(body.error.code).toBe('SEAT_UNAVAILABLE');
            expect(body.error.details?.conflicts).toEqual([seat.label]);
          } else {
            unexpected.push(`${res.status} ${res.text}`);
          }
        }

        expect(unexpected).toEqual([]);
        for (const seat of seats) {
          const tally = perSeat.get(seat.id);
          expect(tally).toEqual({ created: 1, conflict: USERS - 1 });
          const activeClaims = db.get<{ n: number }>(
            'SELECT COUNT(*) AS n FROM hold_seats WHERE event_id = ? AND seat_id = ? AND active = 1',
            eventId,
            seat.id,
          );
          expect(activeClaims?.n).toBe(1);
          const seatStatus = db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seat.id);
          expect(seatStatus?.status).toBe('held');
        }
        expect(winningHoldIds.size).toBe(SEATS);

        // Lazy expiry of earlier rounds' holds has run: r rounds are expired, this round is active.
        const expiredCount = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM holds WHERE status = 'expired'")?.n;
        const activeCount = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM holds WHERE status = 'active'")?.n;
        expect(expiredCount).toBe(round * SEATS);
        expect(activeCount).toBe(SEATS);

        // Losers never hold seats: only the SEATS winning holds exist as active claims.
        expect(
          db.get<{ n: number }>('SELECT COUNT(*) AS n FROM hold_seats WHERE active = 1')?.n,
        ).toBe(SEATS);

        // Advance past the hold TTL so the next round's lazy expiry frees every seat (R19).
        if (round < ROUNDS - 1) clock.advance(TTL_MS + 1_000);
      }

      expect(created).toBe(SEATS * ROUNDS);
      expect(conflicts).toBe(SEATS * USERS * ROUNDS - SEATS * ROUNDS);

      // I1–I5 clean while the last round's active holds exist.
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

      // Final sweep (R19): expire the last round's holds, free every seat, invariants still clean.
      clock.advance(TTL_MS + 1_000);
      const swept = runSweep(db, cfg, clock.now());
      expect(swept.expiredHolds).toBe(SEATS);
      expect(
        db.get<{ n: number }>("SELECT COUNT(*) AS n FROM seats WHERE event_id = ? AND status = 'available'", eventId)?.n,
      ).toBe(SEATS);
      expect(
        db.get<{ n: number }>("SELECT COUNT(*) AS n FROM holds WHERE status = 'active'")?.n,
      ).toBe(0);
      expect(
        db.get<{ n: number }>("SELECT COUNT(*) AS n FROM orders WHERE status = 'pending_payment'")?.n,
      ).toBe(0);
      expect(checkInvariants(db)).toEqual([]);
      expect(seatById.size).toBe(SEATS);
    },
    60_000,
  );

  it(
    '@R17 concurrent overlapping multi-seat requests are all-or-nothing: one winner, every loser holds nothing',
    async () => {
      const ctx = await createContext();
      const { db, cfg, server, clock } = ctx;
      const users: AuthUser[] = [];
      for (let i = 0; i < 12; i += 1) {
        const userId = seedUser(db, 100 + i);
        const sid = createSession(db, userId, cfg, clock.now);
        users.push({ userId, sid });
      }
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
