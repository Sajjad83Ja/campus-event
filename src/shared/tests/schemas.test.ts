import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  VALIDATION_MESSAGES,
  adminEventsListQuerySchema,
  adminReservationsQuerySchema,
  createHoldSchema,
  createPaymentAttemptSchema,
  dateFilterSchema,
  eventCreateSchema,
  eventUpdateSchema,
  eventsListQuerySchema,
  holdCreateSchema,
  idParamSchema,
  idempotencyKeySchema,
  isIsoUtcDateTime,
  isUuidV4,
  loginSchema,
  paginationQuerySchema,
  paymentAttemptCreateSchema,
  paymentConfirmSchema,
  registerSchema,
  testCardOutcome,
} from '@shared/index';

type AnyResult = {
  success: boolean;
  error?: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> };
};

function issuesOf(result: AnyResult) {
  return (result.error?.issues ?? []).map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

const PERSIAN_RE = /[\u0600-\u06FF]/;

const validRegister = { name: 'سارا محمدی', email: 'sara@campus.ac.ir', password: 'Campus1234' };
const validEvent = {
  title: 'همایش هوش مصنوعی',
  description: 'توضیح رویداد',
  venue: 'سالن اصلی دانشگاه',
  startAt: '2027-01-02T15:30:00.000Z',
  endAt: '2027-01-02T18:00:00.000Z',
  priceToman: 120000,
  status: 'published',
  rows: 10,
  seatsPerRow: 20,
};
const validAttempt = {
  cardNumber: '4242 4242 4242 4242',
  expiry: '01/30',
  cvv2: '123',
  cardholderName: 'سارا محمدی',
};

describe('register / login schemas @R2', () => {
  it('@R2 accepts a valid registration and normalises email to trimmed lowercase', () => {
    const result = registerSchema.safeParse({ ...validRegister, email: '  SARA@Campus.AC.ir ' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.email).toBe('sara@campus.ac.ir');
    expect(result.data.name).toBe('سارا محمدی');
    expect(result.data.password).toBe('Campus1234');
  });

  it('@R2 rejects an invalid email with a Persian field error on email', () => {
    for (const email of ['sara', 'sara@', '@campus.ac.ir', 'sara@campus', 'sara @campus.ac.ir']) {
      const result = registerSchema.safeParse({ ...validRegister, email });
      expect(result.success).toBe(false);
      const issue = issuesOf(result).find((i) => i.path === 'email');
      expect(issue, `email=${email}`).toBeDefined();
      expect(issue?.message).toMatch(PERSIAN_RE);
    }
  });

  it('@R2 rejects names outside 2-60 chars after trimming', () => {
    for (const name of ['', 'a', ' a ', 'x'.repeat(61)]) {
      const result = registerSchema.safeParse({ ...validRegister, name });
      expect(result.success).toBe(false);
      expect(issuesOf(result).some((i) => i.path === 'name' && PERSIAN_RE.test(i.message))).toBe(true);
    }
    expect(registerSchema.safeParse({ ...validRegister, name: '  نگار  ' }).success).toBe(true);
    expect(registerSchema.safeParse({ ...validRegister, name: 'x'.repeat(60) }).success).toBe(true);
  });

  it('@R2 rejects weak passwords (too short, no digit, no letter, too long) with a Persian password error', () => {
    for (const password of ['123', 'abcdefgh', '12345678', 'a1'.repeat(65), '']) {
      const result = registerSchema.safeParse({ ...validRegister, password });
      expect(result.success, `password=${password}`).toBe(false);
      const issue = issuesOf(result).find((i) => i.path === 'password');
      expect(issue?.message).toBe(VALIDATION_MESSAGES.password);
      expect(issue?.message).toMatch(PERSIAN_RE);
    }
  });

  it('@R2 accepts boundary passwords: 8 chars with letter+digit, 128 chars, Persian letter + digit', () => {
    for (const password of ['abcd1234', 'a1'.repeat(64), 'رمزرمرز12']) {
      expect(registerSchema.safeParse({ ...validRegister, password }).success, password).toBe(true);
    }
  });

  it('@R2 login accepts email + non-empty password and rejects an empty password', () => {
    expect(loginSchema.safeParse({ email: ' SARA@campus.ac.ir ', password: 'x' }).success).toBe(true);
    const bad = loginSchema.safeParse({ email: 'sara@campus.ac.ir', password: '' });
    expect(bad.success).toBe(false);
    expect(issuesOf(bad).some((i) => i.path === 'password' && PERSIAN_RE.test(i.message))).toBe(true);
  });

  it('@R2 rejects a registration with role/isAdmin instead of ignoring it (strict body, R3)', () => {
    const result = registerSchema.safeParse({ ...validRegister, role: 'admin' });
    expect(result.success).toBe(false);
    expect(issuesOf(result).some((i) => /unrecognized/i.test(i.message))).toBe(true);
  });
});

describe('hold create schema @R15', () => {
  const eventId = randomUUID();

  it('@R15 accepts 1 to 6 unique seat ids of a valid event', () => {
    const one = holdCreateSchema.safeParse({ eventId, seatIds: [randomUUID()] });
    expect(one.success).toBe(true);
    const six = holdCreateSchema.safeParse({ eventId, seatIds: Array.from({ length: 6 }, () => randomUUID()) });
    expect(six.success).toBe(true);
    if (!six.success) return;
    expect(six.data.seatIds).toHaveLength(6);
  });

  it('@R15 rejects zero seats and seven seats with a Persian seatIds error', () => {
    const zero = holdCreateSchema.safeParse({ eventId, seatIds: [] });
    const seven = holdCreateSchema.safeParse({ eventId, seatIds: Array.from({ length: 7 }, () => randomUUID()) });
    for (const result of [zero, seven]) {
      expect(result.success).toBe(false);
      const issue = issuesOf(result).find((i) => i.path === 'seatIds');
      expect(issue?.message).toBe(VALIDATION_MESSAGES.seatIdsCount);
      expect(issue?.message).toMatch(PERSIAN_RE);
    }
  });

  it('@R15 rejects duplicate seat ids', () => {
    const seat = randomUUID();
    const result = holdCreateSchema.safeParse({ eventId, seatIds: [seat, seat] });
    expect(result.success).toBe(false);
    expect(issuesOf(result).find((i) => i.path === 'seatIds')?.message).toBe(VALIDATION_MESSAGES.seatIdsDuplicate);
  });

  it('@R15 rejects non-UUID v4 seat ids, a bad eventId and unknown fields', () => {
    for (const seatIds of [['not-a-uuid'], ['11111111-1111-1111-1111-111111111111']]) {
      const result = holdCreateSchema.safeParse({ eventId, seatIds });
      expect(result.success).toBe(false);
      expect(issuesOf(result).some((i) => i.path === 'seatIds.0' && i.message === VALIDATION_MESSAGES.seatIds)).toBe(
        true,
      );
    }
    const badEvent = holdCreateSchema.safeParse({ eventId: 'nope', seatIds: [randomUUID()] });
    expect(issuesOf(badEvent).find((i) => i.path === 'eventId')?.message).toBe(VALIDATION_MESSAGES.eventId);
    const extra = holdCreateSchema.safeParse({ eventId, seatIds: [randomUUID()], status: 'converted' });
    expect(extra.success).toBe(false);
    expect(issuesOf(extra).some((i) => /unrecognized/i.test(i.message))).toBe(true);
  });

  it('@R15 createHoldSchema respects a configured max seats', () => {
    const strict = createHoldSchema(3);
    expect(strict.safeParse({ eventId, seatIds: Array.from({ length: 3 }, () => randomUUID()) }).success).toBe(true);
    const four = strict.safeParse({ eventId, seatIds: Array.from({ length: 4 }, () => randomUUID()) });
    expect(four.success).toBe(false);
    expect(issuesOf(four).find((i) => i.path === 'seatIds')?.message).toContain('۳');
  });
});

describe('event create / update schema @R38', () => {
  it('@R38 accepts a valid event and boundary layouts (1x1, 1x500, 500x1, free price)', () => {
    expect(eventCreateSchema.safeParse(validEvent).success).toBe(true);
    for (const layout of [
      { rows: 1, seatsPerRow: 1 },
      { rows: 1, seatsPerRow: 500 },
      { rows: 500, seatsPerRow: 1 },
    ]) {
      expect(eventCreateSchema.safeParse({ ...validEvent, ...layout, priceToman: 0 }).success).toBe(true);
    }
    expect(eventCreateSchema.safeParse({ ...validEvent, status: 'draft' }).success).toBe(true);
  });

  it('@R38 rejects title, venue, description and price outside their bounds', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ title: 'ab' }, 'title'],
      [{ title: 'x'.repeat(121) }, 'title'],
      [{ venue: 'a' }, 'venue'],
      [{ venue: 'x'.repeat(121) }, 'venue'],
      [{ description: 'x'.repeat(5001) }, 'description'],
      [{ priceToman: -1 }, 'priceToman'],
      [{ priceToman: 100.5 }, 'priceToman'],
      [{ priceToman: '120000' }, 'priceToman'],
    ];
    for (const [patch, field] of cases) {
      const result = eventCreateSchema.safeParse({ ...validEvent, ...patch });
      expect(result.success, JSON.stringify(patch).slice(0, 40)).toBe(false);
      const issue = issuesOf(result).find((i) => i.path === field);
      expect(issue, field).toBeDefined();
      expect(issue?.message).toMatch(PERSIAN_RE);
    }
  });

  it('@R38 rejects row/seat bounds and totals above 500 seats', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ rows: 0 }, 'rows'],
      [{ rows: 501 }, 'rows'],
      [{ seatsPerRow: 0 }, 'seatsPerRow'],
      [{ seatsPerRow: 501 }, 'seatsPerRow'],
      [{ rows: 21, seatsPerRow: 24 }, 'seatsPerRow'],
      [{ rows: 10, seatsPerRow: 51 }, 'seatsPerRow'],
    ];
    for (const [patch, field] of cases) {
      const result = eventCreateSchema.safeParse({ ...validEvent, ...patch });
      expect(result.success, JSON.stringify(patch)).toBe(false);
      expect(issuesOf(result).some((i) => i.path === field && PERSIAN_RE.test(i.message)), JSON.stringify(patch)).toBe(
        true,
      );
    }
  });

  it('@R38 rejects endAt not after startAt, non-UTC datetimes, rolled-over dates and cancelled status', () => {
    const equal = eventCreateSchema.safeParse({ ...validEvent, endAt: validEvent.startAt });
    expect(issuesOf(equal).find((i) => i.path === 'endAt')?.message).toBe(VALIDATION_MESSAGES.endAtOrder);
    const earlier = eventCreateSchema.safeParse({ ...validEvent, endAt: '2027-01-02T15:00:00.000Z' });
    expect(earlier.success).toBe(false);

    for (const startAt of ['2027-01-02', '2027-01-02T15:30:00+03:30', '2026-02-30T10:00:00Z', '2027-01-02T24:00:00Z']) {
      const result = eventCreateSchema.safeParse({ ...validEvent, startAt });
      expect(result.success, startAt).toBe(false);
      expect(issuesOf(result).some((i) => i.path === 'startAt')).toBe(true);
    }
    expect(eventCreateSchema.safeParse({ ...validEvent, status: 'cancelled' }).success).toBe(false);
  });

  it('@R38 isIsoUtcDateTime accepts fixed-width UTC with or without milliseconds', () => {
    expect(isIsoUtcDateTime('2027-01-02T15:30:00.000Z')).toBe(true);
    expect(isIsoUtcDateTime('2027-01-02T15:30:00Z')).toBe(true);
    expect(isIsoUtcDateTime('2027-01-02T15:30:00.123Z')).toBe(true);
    expect(isIsoUtcDateTime('2027-01-02T15:30:00.12Z')).toBe(false);
    expect(isIsoUtcDateTime('2027-01-02 15:30:00Z')).toBe(false);
  });

  it('@R38 update schema requires at least one field and validates partial fields', () => {
    const empty = eventUpdateSchema.safeParse({});
    expect(empty.success).toBe(false);
    expect(issuesOf(empty)[0]?.message).toBe(VALIDATION_MESSAGES.emptyPatch);
    expect(eventUpdateSchema.safeParse({ title: 'عنوان تازه' }).success).toBe(true);
    expect(eventUpdateSchema.safeParse({ addRows: 5 }).success).toBe(true);
    expect(eventUpdateSchema.safeParse({ addRows: 0 }).success).toBe(true);
    expect(eventUpdateSchema.safeParse({ addRows: -1 }).success).toBe(false);
    expect(eventUpdateSchema.safeParse({ addRows: 501 }).success).toBe(false);
    expect(eventUpdateSchema.safeParse({ status: 'cancelled' }).success).toBe(false);
    expect(eventUpdateSchema.safeParse({ title: 'ab' }).success).toBe(false);
    const badOrder = eventUpdateSchema.safeParse({
      startAt: '2027-01-02T18:00:00.000Z',
      endAt: '2027-01-02T15:30:00.000Z',
    });
    expect(issuesOf(badOrder).find((i) => i.path === 'endAt')?.message).toBe(VALIDATION_MESSAGES.endAtOrder);
    expect(eventUpdateSchema.safeParse({ title: 'عنوان تازه', soldSeats: 0 }).success).toBe(false);
  });
});

describe('strict unknown fields and server-owned values @R44', () => {
  it('@R44 rejects unknown fields on every body schema', () => {
    const cases: Array<[AnyResult, string]> = [
      [registerSchema.safeParse({ ...validRegister, isAdmin: true }), 'isAdmin'],
      [loginSchema.safeParse({ email: 'sara@campus.ac.ir', password: 'x', role: 'admin' }), 'role'],
      [holdCreateSchema.safeParse({ eventId: randomUUID(), seatIds: [randomUUID()], userId: randomUUID() }), 'userId'],
      [eventCreateSchema.safeParse({ ...validEvent, soldSeats: 0 }), 'soldSeats'],
      [eventCreateSchema.safeParse({ ...validEvent, price_toman: 1 }), 'price_toman'],
      [
        paymentConfirmSchema.safeParse({ attemptId: randomUUID(), amountToman: 120000, status: 'paid' }),
        'status',
      ],
      [createPaymentAttemptSchema(() => new Date('2026-12-27T10:00:00Z')).safeParse({ ...validAttempt, pan: 'x' }), 'pan'],
    ];
    for (const [result, key] of cases) {
      expect(result.success, key).toBe(false);
      expect(issuesOf(result).some((i) => /unrecognized/i.test(i.message)), key).toBe(true);
    }
  });

  it('@R44 query schemas coerce numbers, apply defaults, bound pageSize and reject unknown params', () => {
    const defaults = paginationQuerySchema.safeParse({});
    expect(defaults.success).toBe(true);
    if (defaults.success) expect(defaults.data).toEqual({ page: 1, pageSize: 20 });

    const coerced = paginationQuerySchema.safeParse({ page: '3', pageSize: '50' });
    expect(coerced.success).toBe(true);
    if (coerced.success) expect(coerced.data).toEqual({ page: 3, pageSize: 50 });

    for (const bad of [{ page: '0' }, { page: 'abc' }, { pageSize: '51' }, { pageSize: '0' }, { page: '1.5' }]) {
      const result = paginationQuerySchema.safeParse(bad);
      expect(result.success, JSON.stringify(bad)).toBe(false);
      expect(issuesOf(result).every((i) => PERSIAN_RE.test(i.message))).toBe(true);
    }

    expect(paginationQuerySchema.safeParse({ sort: 'price' }).success).toBe(false);
    expect(eventsListQuerySchema.safeParse({ category: 'ai' }).success).toBe(false);
    expect(adminEventsListQuerySchema.safeParse({ unknown: '1' }).success).toBe(false);
    expect(adminReservationsQuerySchema.safeParse({ sort: 'created' }).success).toBe(false);
  });

  it('@R44 admin list queries filter by enum/date/uuid and reject bad values', () => {
    const eventsQuery = adminEventsListQuerySchema.safeParse({ status: 'draft', page: '2' });
    expect(eventsQuery.success).toBe(true);
    if (eventsQuery.success) expect(eventsQuery.data).toEqual({ status: 'draft', page: 2, pageSize: 20 });
    expect(adminEventsListQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);

    const eventId = randomUUID();
    const resQuery = adminReservationsQuerySchema.safeParse({ eventId, status: 'refunded', pageSize: '10' });
    expect(resQuery.success).toBe(true);
    if (resQuery.success) expect(resQuery.data).toEqual({ eventId, status: 'refunded', page: 1, pageSize: 10 });
    expect(adminReservationsQuerySchema.safeParse({ status: 'declined' }).success).toBe(false);
    expect(adminReservationsQuerySchema.safeParse({ eventId: 'nope' }).success).toBe(false);
  });

  it('@R44 date filters normalise Persian digits and reject malformed dates', () => {
    const jalali = dateFilterSchema.safeParse('۱۴۰۵/۱۰/۱۲');
    expect(jalali.success).toBe(true);
    if (jalali.success) expect(jalali.data).toBe('1405/10/12');
    expect(dateFilterSchema.safeParse('2027-01-02').success).toBe(true);
    expect(dateFilterSchema.safeParse('2027-02-31').success).toBe(false);
    expect(dateFilterSchema.safeParse('1405/13/01').success).toBe(false);
    expect(dateFilterSchema.safeParse('tomorrow').success).toBe(false);

    const list = eventsListQuerySchema.safeParse({ q: 'هوش', from: '۱۴۰۵/۱۰/۱۲', to: '2027-01-05' });
    expect(list.success).toBe(true);
    if (list.success) expect(list.data.from).toBe('1405/10/12');
    expect(eventsListQuerySchema.safeParse({ q: 'x'.repeat(121) }).success).toBe(false);
  });

  it('@R44 id param accepts only UUID v4 and rejects extra keys', () => {
    const id = randomUUID();
    expect(idParamSchema.safeParse({ id }).success).toBe(true);
    expect(isUuidV4(id)).toBe(true);
    expect(idParamSchema.safeParse({ id: '11111111-1111-1111-1111-111111111111' }).success).toBe(false);
    expect(idParamSchema.safeParse({ id: 'abc' }).success).toBe(false);
    expect(idParamSchema.safeParse({ id, extra: '1' }).success).toBe(false);
  });
});

describe('payment schemas @R24', () => {
  it('@R24 accepts a test card with spaces and normalises cardNumber to 16 digits', () => {
    const result = paymentAttemptCreateSchema.safeParse(validAttempt);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.cardNumber).toBe('4242424242424242');
    expect(result.data.cardNumber).toHaveLength(16);
  });

  it('@R24 rejects card numbers that are not 16 digits (spaces ignored)', () => {
    for (const cardNumber of [
      '424242424242424',
      '42424242424242421',
      '4242 4242 4242 424',
      '4242-4242-4242-4242',
      'abcd efgh ijkl mnop',
      '',
    ]) {
      const result = paymentAttemptCreateSchema.safeParse({ ...validAttempt, cardNumber });
      expect(result.success, cardNumber).toBe(false);
      expect(issuesOf(result).find((i) => i.path === 'cardNumber')?.message).toBe(VALIDATION_MESSAGES.cardNumber);
    }
  });

  it('@R24 validates expiry MM/YY format and rejects past months', () => {
    const schema = createPaymentAttemptSchema(() => new Date('2026-12-27T10:00:00.000Z'));
    expect(schema.safeParse({ ...validAttempt, expiry: '12/26' }).success).toBe(true);
    expect(schema.safeParse({ ...validAttempt, expiry: '01/27' }).success).toBe(true);
    for (const expiry of ['11/26', '01/20', '13/27', '00/27', '1/27', '12-27', '1227']) {
      const result = schema.safeParse({ ...validAttempt, expiry });
      expect(result.success, expiry).toBe(false);
      expect(issuesOf(result).find((i) => i.path === 'expiry')?.message).toBe(VALIDATION_MESSAGES.expiry);
    }
  });

  it('@R24 validates CVV2 (2-4 digits) and cardholder name (2-80 chars)', () => {
    for (const cvv2 of ['12', '123', '1234']) {
      expect(paymentAttemptCreateSchema.safeParse({ ...validAttempt, cvv2 }).success, cvv2).toBe(true);
    }
    for (const cvv2 of ['1', '12345', '12a', '']) {
      expect(paymentAttemptCreateSchema.safeParse({ ...validAttempt, cvv2 }).success, cvv2).toBe(false);
    }
    for (const cardholderName of ['ا', 'x'.repeat(81), '']) {
      const result = paymentAttemptCreateSchema.safeParse({ ...validAttempt, cardholderName });
      expect(result.success).toBe(false);
      expect(issuesOf(result).find((i) => i.path === 'cardholderName')?.message).toBe(
        VALIDATION_MESSAGES.cardholderName,
      );
    }
    expect(paymentAttemptCreateSchema.safeParse({ ...validAttempt, cardholderName: 'x'.repeat(80) }).success).toBe(
      true,
    );
  });

  it('@R24 maps the documented test cards and treats any other number as declined', () => {
    expect(testCardOutcome('4242 4242 4242 4242')).toBe('success');
    expect(testCardOutcome('4000 0000 0000 0002')).toBe('declined');
    expect(testCardOutcome('4000 0000 0000 9995')).toBe('timeout');
    expect(testCardOutcome('4111 1111 1111 1111')).toBe('declined');
  });
});

describe('payment confirm and idempotency schemas @R31', () => {
  it('@R31 accepts attemptId + non-negative integer amountToman', () => {
    const attemptId = randomUUID();
    const ok = paymentConfirmSchema.safeParse({ attemptId, amountToman: 120000 });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data).toEqual({ attemptId, amountToman: 120000 });
    expect(paymentConfirmSchema.safeParse({ attemptId, amountToman: 0 }).success).toBe(true);
  });

  it('@R31 rejects negative/non-integer amounts and a non-UUID attemptId', () => {
    const attemptId = randomUUID();
    for (const amountToman of [-1, 10.5, '120000']) {
      const result = paymentConfirmSchema.safeParse({ attemptId, amountToman });
      expect(result.success, String(amountToman)).toBe(false);
      expect(issuesOf(result).find((i) => i.path === 'amountToman')?.message).toBe(VALIDATION_MESSAGES.amountToman);
    }
    const badAttempt = paymentConfirmSchema.safeParse({ attemptId: 'abc', amountToman: 1000 });
    expect(issuesOf(badAttempt).find((i) => i.path === 'attemptId')?.message).toBe(VALIDATION_MESSAGES.attemptId);
  });

  it('@R31 idempotency key header must be a UUID v4 within 255 chars', () => {
    expect(idempotencyKeySchema.safeParse(randomUUID()).success).toBe(true);
    expect(idempotencyKeySchema.safeParse('not-a-uuid').success).toBe(false);
    expect(idempotencyKeySchema.safeParse('11111111-1111-1111-1111-111111111111').success).toBe(false);
    expect(idempotencyKeySchema.safeParse(`${randomUUID()}${'a'.repeat(230)}`).success).toBe(false);
  });
});
