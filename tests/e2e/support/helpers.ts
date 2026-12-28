// UI-level helpers shared by the E2E specs: unique test users, seeded event discovery,
// seat selection, hold -> checkout -> gateway -> result flows and Jalali date helpers.
// Everything here uses roles/labels/ids from the app's public DOM contract.
import { randomBytes } from 'node:crypto';
import { expect, type Locator, type Page } from '@playwright/test';

import { TXT } from './text';

export const USER_NAME = 'سارا محمدی';
export const USER_PASSWORD = 'E2ePass1234';

export const CARD_SUCCESS = '4242424242424242';
export const CARD_DECLINED = '4000000000000002';
export const CARD_TIMEOUT = '4000000000009995';
export const CARD_EXPIRY = '12/34';
export const CARD_CVV = '123';
export const CARD_HOLDER = 'SARA MOHAMMADI';

export interface TestUser {
  name: string;
  email: string;
  password: string;
}

export function uniqueEmail(prefix = 'e2e'): string {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}@campus.local`;
}

export function newUser(prefix = 'e2e'): TestUser {
  return { name: USER_NAME, email: uniqueEmail(prefix), password: USER_PASSWORD };
}

export interface EventSummary {
  id: string;
  title: string;
  priceToman: number;
  availableSeats: number;
}

export interface SeededEvents {
  ai: EventSummary;
  ui: EventSummary;
  poetry: EventSummary;
}

/** Resolves the deterministic ids of the seeded demo events through the public list API. */
export async function getSeededEvents(page: Page): Promise<SeededEvents> {
  const response = await page.request.get('/api/events?pageSize=50');
  expect(response.ok(), 'GET /api/events should succeed').toBeTruthy();
  const body = (await response.json()) as { items: EventSummary[] };
  const byTitle = (title: string): EventSummary => {
    const found = body.items.find((item) => item.title === title);
    if (!found) throw new Error(`seeded event not found: ${title}`);
    return found;
  };
  return {
    ai: byTitle(TXT.eventAi),
    ui: byTitle(TXT.eventUi),
    poetry: byTitle(TXT.eventPoetry),
  };
}

// ---------------------------------------------------------------------------
// auth flows
// ---------------------------------------------------------------------------

export async function registerViaUi(
  page: Page,
  user: TestUser,
  expectUrl: RegExp = /\/tickets$/,
): Promise<void> {
  await page.goto('/register');
  await expect(page.getByRole('heading', { name: TXT.registerHeading, level: 1 })).toBeVisible();
  await page.locator('#register-name').fill(user.name);
  await page.locator('#register-email').fill(user.email);
  await page.locator('#register-password').fill(user.password);
  await page.getByRole('button', { name: TXT.registerSubmit, exact: true }).click();
  await expect(page).toHaveURL(expectUrl, { timeout: 15_000 });
}

export async function fillLoginForm(page: Page, email: string, password: string): Promise<void> {
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: TXT.loginSubmit, exact: true }).click();
}

export async function loginViaUi(
  page: Page,
  email: string,
  password: string,
  expectUrl: RegExp = /\/tickets$/,
): Promise<void> {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: TXT.loginHeading, level: 1 })).toBeVisible();
  await fillLoginForm(page, email, password);
  await expect(page).toHaveURL(expectUrl, { timeout: 15_000 });
}

/** Registers a fresh student and leaves the page on `/tickets`. */
export async function signUpStudent(page: Page, prefix = 'e2e'): Promise<TestUser> {
  const user = newUser(prefix);
  await registerViaUi(page, user);
  return user;
}

// ---------------------------------------------------------------------------
// event detail / seat map
// ---------------------------------------------------------------------------

export function seatMap(page: Page): Locator {
  return page.getByRole('grid', { name: TXT.seatMapLabel });
}

export async function openEvent(page: Page, eventId: string): Promise<Locator> {
  await page.goto(`/events/${encodeURIComponent(eventId)}`);
  const grid = seatMap(page);
  await expect(grid).toBeVisible({ timeout: 15_000 });
  return grid;
}

export interface PickedSeat {
  id: string;
  /** Accessible label without the status suffix, e.g. «ردیف ۱، صندلی ۲». */
  baseLabel: string;
}

function baseSeatLabel(ariaLabel: string | null): string {
  const value = ariaLabel ?? '';
  const suffix = `، ${TXT.seatAvailable}`;
  return value.endsWith(suffix) ? value.slice(0, -suffix.length) : value;
}

/**
 * Picks the first `count` seats that are still available in the loaded seat map by clicking
 * them (selection state is verified through aria-pressed). Returns ids + base labels.
 */
export async function selectAvailableSeats(page: Page, count: number): Promise<PickedSeat[]> {
  await expect(seatMap(page)).toBeVisible();
  const picked: PickedSeat[] = [];
  for (let index = 0; index < count; index += 1) {
    const seat = page.locator('button[data-seat-id][aria-pressed="false"]').first();
    await expect(seat, `an available seat should exist for pick #${index + 1}`).toBeVisible({
      timeout: 10_000,
    });
    const id = await seat.getAttribute('data-seat-id');
    const label = await seat.getAttribute('aria-label');
    if (!id) throw new Error('seat button is missing data-seat-id');
    picked.push({ id, baseLabel: baseSeatLabel(label) });
    await seat.click();
    await expect(page.locator(`button[data-seat-id="${id}"]`)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }
  return picked;
}

export function seatButton(page: Page, seatId: string): Locator {
  return page.locator(`button[data-seat-id="${seatId}"]`);
}

/** Clicks the hold button and waits for the checkout route; returns the hold id. */
export async function holdSelectedSeats(page: Page): Promise<string> {
  await page.getByRole('button', { name: TXT.holdButton, exact: true }).click();
  await expect(page).toHaveURL(/\/checkout\/[0-9a-z-]+/i, { timeout: 15_000 });
  const match = /\/checkout\/([^/?#]+)/.exec(page.url());
  if (!match) throw new Error(`unexpected checkout url: ${page.url()}`);
  return decodeURIComponent(match[1] as string);
}

/** On the checkout page: clicks «پرداخت» and waits for the gateway route; returns the order id. */
export async function proceedToGateway(page: Page): Promise<string> {
  await expect(page.getByRole('heading', { name: TXT.checkoutTitle, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: TXT.checkoutPay, exact: true }).click();
  await expect(page).toHaveURL(/\/payment\/[0-9a-z-]+\/?$/i, { timeout: 15_000 });
  const match = /\/payment\/([^/?#]+)\/?$/.exec(page.url());
  if (!match) throw new Error(`unexpected gateway url: ${page.url()}`);
  return decodeURIComponent(match[1] as string);
}

// ---------------------------------------------------------------------------
// gateway / payment
// ---------------------------------------------------------------------------

export function gatewaySubmitButton(page: Page): Locator {
  return page.locator('.card-form__actions button[type="submit"]');
}

export async function fillCard(page: Page, cardNumber: string): Promise<void> {
  const digits = cardNumber.replace(/\s+/g, '');
  await page.locator('#cardNumber').fill(digits);
  await page.locator('#expiry').fill(CARD_EXPIRY);
  await page.locator('#cvv2').fill(CARD_CVV);
  await page.locator('#cardholderName').fill(CARD_HOLDER);
}

/** Fills the card form and submits; waits for the result route and returns the order id. */
export async function payWithCard(page: Page, cardNumber: string): Promise<string> {
  await expect(page.getByRole('heading', { name: TXT.gatewayTitle, level: 1 })).toBeVisible();
  await fillCard(page, cardNumber);
  await gatewaySubmitButton(page).click();
  await expect(page).toHaveURL(/\/payment\/[0-9a-z-]+\/result\/?$/i, { timeout: 30_000 });
  const match = /\/payment\/([^/?#]+)\/result\/?$/.exec(page.url());
  if (!match) throw new Error(`unexpected result url: ${page.url()}`);
  return decodeURIComponent(match[1] as string);
}

export async function cancelOnGateway(page: Page): Promise<string> {
  await expect(page.getByRole('heading', { name: TXT.gatewayTitle, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: TXT.gatewayCancel, exact: true }).click();
  await expect(page).toHaveURL(/\/payment\/[0-9a-z-]+\/result\/?$/i, { timeout: 30_000 });
  const match = /\/payment\/([^/?#]+)\/result\/?$/.exec(page.url());
  if (!match) throw new Error(`unexpected result url: ${page.url()}`);
  return decodeURIComponent(match[1] as string);
}

// ---------------------------------------------------------------------------
// admin helpers
// ---------------------------------------------------------------------------

export interface AdminSession {
  email: string;
  password: string;
}

/** Logs an admin in on the current page context; lands on /admin/events. */
export async function loginAsAdmin(page: Page, admin: AdminSession): Promise<void> {
  await loginViaUi(page, admin.email, admin.password, /\/admin\/events$/);
}

/** Returns a locator for the admin events table row with the given title. */
export function adminEventRow(page: Page, title: string): Locator {
  return page.locator('tr[data-event-id]').filter({ hasText: title });
}

// ---------------------------------------------------------------------------
// Jalali date helpers (for admin create-event form input, Latin digits accepted)
// ---------------------------------------------------------------------------

export interface JalaliDate {
  jy: number;
  jm: number;
  jd: number;
}

/** Gregorian -> Jalali (Birashk-free standard arithmetic conversion). */
export function gregorianToJalali(gy: number, gm: number, gd: number): JalaliDate {
  const gDaysInMonth = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  let jy = gy <= 1600 ? 0 : 979;
  let gYear = gy <= 1600 ? gy - 621 : gy - 1600;
  const leapAdjustedYear = gm > 2 ? gYear + 1 : gYear;
  let days =
    365 * gYear +
    Math.floor((leapAdjustedYear + 3) / 4) -
    Math.floor((leapAdjustedYear + 99) / 100) +
    Math.floor((leapAdjustedYear + 399) / 400) -
    80 +
    gd +
    (gDaysInMonth[gm - 1] ?? 0);
  jy += 33 * Math.floor(days / 12053);
  days %= 12053;
  jy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    jy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
  const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
  return { jy, jm, jd };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/** Converts Latin digits in a string to Persian digits (۰–۹). */
export function toPersianDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (digit) => PERSIAN_DIGITS[Number(digit)] as string);
}

/** Matches a Jalali date-time rendered like «شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰» with Persian digits. */
export const JALALI_DATETIME_RE =
  /[\u0621-\u06FF\u200c]+ [۰-۹]{1,2} [\u0621-\u06FF\u200c]+ [۰-۹]{4} — [۰-۹]{2}:[۰-۹]{2}/;

/** Jalali `YYYY/MM/DD` for today + `daysFromNow` (local date of the test machine). */
export function jalaliDateString(daysFromNow: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  const { jy, jm, jd } = gregorianToJalali(date.getFullYear(), date.getMonth() + 1, date.getDate());
  return `${jy}/${pad2(jm)}/${pad2(jd)}`;
}

// ---------------------------------------------------------------------------
// keyboard-only helpers (real Tab presses; no programmatic .focus() on journey steps)
// ---------------------------------------------------------------------------

export interface FocusInfo {
  tag: string;
  id: string;
  text: string;
  ariaLabel: string;
  dataSeatId: string | null;
  href: string | null;
  rowText: string | null;
  isSubmit: boolean;
  isBody: boolean;
}

/** Snapshot of the currently focused element (after the browser's own Tab/arrow handling). */
export async function readFocus(page: Page): Promise<FocusInfo> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body || el === document.documentElement) {
      return {
        tag: el?.tagName ?? '',
        id: '',
        text: '',
        ariaLabel: '',
        dataSeatId: null,
        href: null,
        rowText: null,
        isSubmit: false,
        isBody: true,
      };
    }
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const row = el.closest('tr');
    return {
      tag: el.tagName,
      id: el.id ?? '',
      text,
      ariaLabel: el.getAttribute('aria-label') ?? '',
      dataSeatId: el.getAttribute('data-seat-id'),
      href: el.getAttribute('href'),
      rowText: row ? (row.textContent ?? '').replace(/\s+/g, ' ').trim() : null,
      isSubmit: el instanceof HTMLButtonElement && el.type === 'submit',
      isBody: false,
    };
  });
}

function describeFocus(info: FocusInfo): string {
  if (info.isBody) return '<body>';
  const name = info.ariaLabel || info.text;
  return `${info.tag}${info.id ? `#${info.id}` : ''}${info.dataSeatId ? `[seat]` : ''} "${name.slice(0, 40)}"`;
}

/**
 * Presses Tab until the focused element matches `match` (checked in Node against a snapshot of
 * document.activeElement). Focus may pass through <body> when it wraps from the end of the
 * document back to the first focusable element (e.g. after a route change moved focus to the
 * main heading); the wrap is recorded in the trail and tabbing continues up to `maxTabs`.
 */
export async function tabTo(
  page: Page,
  label: string,
  match: (info: FocusInfo) => boolean,
  maxTabs = 80,
): Promise<FocusInfo> {
  const trail: string[] = [];
  for (let index = 0; index < maxTabs; index += 1) {
    await page.keyboard.press('Tab');
    const info = await readFocus(page);
    if (match(info)) return info;
    trail.push(describeFocus(info));
  }
  throw new Error(`tabTo(${label}) gave up after ${maxTabs} Tab presses; visited: ${trail.join(' > ')}`);
}

/** Same as `tabTo` but moves backwards with Shift+Tab. */
export async function shiftTabTo(
  page: Page,
  label: string,
  match: (info: FocusInfo) => boolean,
  maxTabs = 30,
): Promise<FocusInfo> {
  const trail: string[] = [];
  for (let index = 0; index < maxTabs; index += 1) {
    await page.keyboard.press('Shift+Tab');
    const info = await readFocus(page);
    if (match(info)) return info;
    trail.push(describeFocus(info));
  }
  throw new Error(
    `shiftTabTo(${label}) gave up after ${maxTabs} Shift+Tab presses; visited: ${trail.join(' > ')}`,
  );
}

/** Presses Tab until an input with the given id is focused, then types the value. */
export async function tabType(page: Page, id: string, value: string): Promise<void> {
  await tabTo(page, `#${id}`, (info) => info.id === id);
  await page.keyboard.type(value);
}

/** Presses Enter and waits for the focused element's activation to settle. */
export async function pressEnter(page: Page): Promise<void> {
  await page.keyboard.press('Enter');
}
