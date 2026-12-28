#!/usr/bin/env node
// Visual QA capture for Stage 6 (G4) — evidence tooling, NOT part of the Playwright test runner.
//
//   node reports/visual-qa/capture.mjs
//
// What it does:
//   1. Seeds a throwaway SQLite database (db/seed.ts via scripts/perf/server.mjs) with demo
//      student/events and a runtime-generated admin (credentials stay in memory, never printed).
//   2. Starts the production server (NODE_ENV=production) serving the already-built SPA
//      (src/web/dist) on a free localhost port.
//   3. Drives Chromium (the installed Playwright library, not @playwright/test) at 1440x900 and
//      360x800 through the key pages and writes PNGs to reports/visual-qa/{desktop,mobile}/.
//   4. Writes reports/visual-qa/diagnostics.json with layout checks per page (horizontal
//      overflow, elements outside the viewport, Latin words/digits in visible text, console errors).
//
// It never runs the Playwright test runner and never touches reports/e2e/.
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import {
  findFreePort,
  removeTempDatabase,
  seedTempDatabase,
  spawnProdServer,
  stopServer,
  waitForHealth,
} from '../../scripts/perf/server.mjs';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));
const DESKTOP_DIR = join(HERE, 'desktop');
const MOBILE_DIR = join(HERE, 'mobile');
const DIAG_PATH = join(HERE, 'diagnostics.json');
const Z = '\u200c';

const TXT = {
  registerHeading: `ثبت${Z}نام`,
  registerSubmit: `ثبت${Z}نام`,
  loginHeading: 'ورود به حساب',
  loginSubmit: 'ورود',
  holdButton: `نگه${Z}داشتن صندلی${Z}ها`,
  checkoutTitle: 'تأیید رزرو',
  checkoutPay: 'پرداخت',
  gatewayTitle: 'درگاه پرداخت',
  gatewaySubmitPrefix: 'پرداخت',
  resultSuccessTitle: 'پرداخت موفق بود',
  ticketsTitle: `بلیت${Z}های من`,
  ticketCodeLabel: 'کد بلیت',
  forbiddenTitle: 'دسترسی مجاز نیست',
  notFoundTitle: 'این صفحه پیدا نشد',
  adminEventsTitle: `پنل مدیریت — رویدادها`,
  adminReservationsTitle: 'رزروها',
  seatMapLabel: `نقشه صندلی${Z}ها`,
};

const CARD_SUCCESS = '4242424242424242';

function cleanDir(dir) {
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) {
    if (name.toLowerCase().endsWith('.png')) rmSync(join(dir, name), { force: true });
  }
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function settle(page, waitMs = 350) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await delay(waitMs);
}

const diagnostics = [];

async function collectDiagnostics(page, viewportName, pageName, consoleErrors) {
  const data = await page.evaluate(() => {
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const overflowX = Math.max(0, doc.scrollWidth - doc.clientWidth);
    const offenders = [];
    const isScroller = (el) => {
      let p = el.parentElement;
      while (p && p !== document.body) {
        const cs = getComputedStyle(p);
        if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1) {
          return true;
        }
        p = p.parentElement;
      }
      return false;
    };
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      if ((r.right > vw + 1 || r.left < -1) && !isScroller(el)) {
        offenders.push({
          tag: el.tagName,
          cls: String(el.className ?? '').slice(0, 60),
          left: Math.round(r.left),
          right: Math.round(r.right),
          text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50),
        });
        if (offenders.length >= 12) break;
      }
    }
    // Visible Latin text outside explicit LTR tokens (same rule as tests/e2e/support/persian.ts).
    const latinWords = [];
    const latinDigits = [];
    const allow = ['CVV2', 'CVV'];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const text = (node.textContent ?? '').trim();
      const parent = node.parentElement;
      if (text && parent && parent.getClientRects().length > 0) {
        const ltrScoped = parent.closest('code, [dir="ltr"], script, style, noscript, textarea');
        if (!ltrScoped) {
          let cleaned = text;
          for (const token of allow) cleaned = cleaned.split(token).join('');
          cleaned = cleaned.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '');
          const word = /[A-Za-z]{2,}/.exec(cleaned);
          const digit = /[0-9]/.exec(cleaned);
          if (word) latinWords.push({ token: word[0], context: text.slice(0, 80) });
          else if (digit) latinDigits.push({ token: digit[0], context: text.slice(0, 80) });
        }
      }
      node = walker.nextNode();
    }
    const h1 = document.querySelector('h1');
    return {
      url: location.pathname + location.search,
      title: document.title,
      lang: doc.getAttribute('lang'),
      dir: doc.getAttribute('dir'),
      h1: h1 ? (h1.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) : null,
      viewportWidth: vw,
      scrollWidth: doc.scrollWidth,
      overflowX,
      offenders,
      latinWords: latinWords.slice(0, 12),
      latinDigits: latinDigits.slice(0, 12),
    };
  });
  diagnostics.push({
    viewport: viewportName,
    page: pageName,
    ...data,
    consoleErrors: [...new Set(consoleErrors)].slice(0, 10),
  });
}

async function capture(page, dir, viewportName, name, { fullPage = true, consoleErrors = [] } = {}) {
  await settle(page);
  const file = join(dir, `${name}.png`);
  await page.screenshot({ path: file, fullPage, animations: 'disabled' });
  await collectDiagnostics(page, viewportName, name, consoleErrors);
  console.log(`captured ${viewportName}/${name}.png  (${page.url()})`);
}

function trackErrors(page) {
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text().slice(0, 200)}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err.message).slice(0, 200)}`));
  return errors;
}

async function getEvents(page) {
  const res = await page.request.get('/api/events?pageSize=50');
  if (!res.ok()) throw new Error(`GET /api/events failed: ${res.status()}`);
  const body = await res.json();
  if (!body.items || body.items.length === 0) throw new Error('no seeded events');
  return body.items;
}

async function registerStudent(page, student) {
  await page.goto('/register');
  await page.getByRole('heading', { name: TXT.registerHeading, level: 1 }).waitFor({ timeout: 15000 });
  await page.locator('#register-name').fill(student.name);
  await page.locator('#register-email').fill(student.email);
  await page.locator('#register-password').fill(student.password);
  await page.getByRole('button', { name: TXT.registerSubmit, exact: true }).click();
  await page.waitForURL(/\/tickets$/, { timeout: 20000 });
}

async function login(page, email, password, expectUrl) {
  await page.goto('/login');
  await page.getByRole('heading', { name: TXT.loginHeading, level: 1 }).waitFor({ timeout: 15000 });
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: TXT.loginSubmit, exact: true }).click();
  await page.waitForURL(expectUrl, { timeout: 20000 });
}

async function openEventAndHold(page, eventId, seatCount) {
  await page.goto(`/events/${encodeURIComponent(eventId)}`);
  await page.getByRole('grid', { name: TXT.seatMapLabel }).waitFor({ timeout: 15000 });
  for (let i = 0; i < seatCount; i += 1) {
    const seat = page.locator('button[data-seat-id][aria-pressed="false"]').first();
    await seat.waitFor({ timeout: 10000 });
    await seat.click();
  }
  await page.getByRole('button', { name: TXT.holdButton, exact: true }).click();
  await page.waitForURL(/\/checkout\/[0-9a-z-]+/i, { timeout: 20000 });
}

async function guestPages(page, dir, viewportName, events) {
  const errs = trackErrors(page);
  await page.goto('/');
  await page.getByRole('heading', { level: 1 }).waitFor({ timeout: 15000 });
  await page.getByRole('list', { name: 'فهرست رویدادها' }).waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '01-events-list', { fullPage: true, consoleErrors: errs });

  await page.goto(`/events/${encodeURIComponent(events[0].id)}`);
  await page.getByRole('grid', { name: TXT.seatMapLabel }).waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '02-event-detail-seat-map', { fullPage: true, consoleErrors: errs });

  await page.goto('/login');
  await page.getByRole('heading', { name: TXT.loginHeading, level: 1 }).waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '03-login', { fullPage: false, consoleErrors: errs });

  await page.goto('/register');
  await page.getByRole('heading', { name: TXT.registerHeading, level: 1 }).waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '04-register', { fullPage: false, consoleErrors: errs });

  await page.goto('/this-page-does-not-exist');
  await page.getByRole('heading', { name: TXT.notFoundTitle, level: 1 }).waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '12-not-found-404', { fullPage: false, consoleErrors: errs });
}

async function studentFlow(page, dir, viewportName, events, student, { register, seatCount }) {
  const errs = trackErrors(page);
  if (register) await registerStudent(page, student);
  else await login(page, student.email, student.password, /\/tickets$/);

  await openEventAndHold(page, events[0].id, seatCount);
  await page.getByRole('heading', { name: TXT.checkoutTitle, level: 1 }).waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '05-checkout', { fullPage: true, consoleErrors: errs });

  // Advance to the gateway without clicking through twice: if we are still on checkout, click pay.
  await page.getByRole('button', { name: TXT.checkoutPay, exact: true }).click();
  await page.waitForURL(/\/payment\/[0-9a-z-]+\/?$/i, { timeout: 20000 });
  await page.getByRole('heading', { name: TXT.gatewayTitle, level: 1 }).waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '06-gateway', { fullPage: true, consoleErrors: errs });

  await page.locator('#cardNumber').fill(CARD_SUCCESS);
  await page.locator('#expiry').fill('12/34');
  await page.locator('#cvv2').fill('123');
  await page.locator('#cardholderName').fill('SARA MOHAMMADI');
  await page.locator('.card-form__actions button[type="submit"]').click();
  await page.waitForURL(/\/payment\/[0-9a-z-]+\/result\/?$/i, { timeout: 30000 });
  await page.getByRole('heading', { name: TXT.resultSuccessTitle }).waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '07-payment-result-success', { fullPage: false, consoleErrors: errs });

  await page.goto('/tickets');
  await page.getByRole('heading', { name: TXT.ticketsTitle }).waitFor({ timeout: 15000 });
  await page.getByText(TXT.ticketCodeLabel).first().waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '08-my-tickets', { fullPage: true, consoleErrors: errs });

  await page.goto('/admin/events');
  await page.getByRole('heading', { name: TXT.forbiddenTitle, level: 1 }).waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '11-forbidden-403', { fullPage: false, consoleErrors: errs });
}

async function adminFlow(browser, baseUrl, dir, viewportName, admin, viewport, isMobile) {
  const context = await browser.newContext({
    baseURL: baseUrl,
    viewport,
    isMobile,
    hasTouch: isMobile,
    deviceScaleFactor: 1,
    locale: 'fa-IR',
    timezoneId: 'Asia/Tehran',
  });
  const page = await context.newPage();
  const errs = trackErrors(page);
  await login(page, admin.email, admin.password, /\/admin\/events$/);
  await page.getByRole('table').first().waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '09-admin-events', { fullPage: true, consoleErrors: errs });

  await page.goto('/admin/reservations');
  await page.getByRole('heading', { name: TXT.adminReservationsTitle }).waitFor({ timeout: 15000 });
  await page.locator('table tbody tr').first().waitFor({ timeout: 15000 });
  await capture(page, dir, viewportName, '10-admin-reservations', { fullPage: true, consoleErrors: errs });
  await context.close();
}

async function main() {
  cleanDir(DESKTOP_DIR);
  cleanDir(MOBILE_DIR);

  const dir = mkdtempSync(join(tmpdir(), 'campus-visual-qa-'));
  const databasePath = join(dir, 'qa.sqlite');
  const suffix = randomBytes(4).toString('hex');
  // Runtime-only credentials (never printed or written to reports).
  const admin = {
    email: `qa-admin-${suffix}@qa.local`,
    password: `Qa${randomBytes(12).toString('hex')}9`,
  };
  const student = {
    name: 'سارا محمدی',
    email: `qa-student-${suffix}@campus.local`,
    password: `QaPass${randomBytes(4).toString('hex')}7`,
  };

  let server = null;
  let browser = null;
  try {
    seedTempDatabase({ databasePath, adminEmail: admin.email, adminPassword: admin.password });
    const port = await findFreePort();
    const baseUrl = `http://localhost:${port}`;
    server = spawnProdServer({
      port,
      databasePath,
      env: { IP_MAX_AUTH_PER_WINDOW: '100000', HOLD_LIMIT: '100' },
    });
    await waitForHealth(baseUrl, server);
    console.log(`visual-qa server ready: ${baseUrl} (NODE_ENV=production, temp db)`);

    browser = await chromium.launch({ headless: true });

    // ---- Desktop 1440x900 ----
    const desktop = await browser.newContext({
      baseURL: baseUrl,
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      locale: 'fa-IR',
      timezoneId: 'Asia/Tehran',
    });
    const dPage = await desktop.newPage();
    const events = await getEvents(dPage);
    await guestPages(dPage, DESKTOP_DIR, 'desktop', events);
    await studentFlow(dPage, DESKTOP_DIR, 'desktop', events, student, { register: true, seatCount: 2 });
    await desktop.close();
    await adminFlow(browser, baseUrl, DESKTOP_DIR, 'desktop', admin, { width: 1440, height: 900 }, false);

    // ---- Mobile 360x800 ----
    const mobile = await browser.newContext({
      baseURL: baseUrl,
      viewport: { width: 360, height: 800 },
      deviceScaleFactor: 1,
      isMobile: true,
      hasTouch: true,
      locale: 'fa-IR',
      timezoneId: 'Asia/Tehran',
    });
    const mPage = await mobile.newPage();
    await guestPages(mPage, MOBILE_DIR, 'mobile', events);
    await studentFlow(mPage, MOBILE_DIR, 'mobile', events, student, { register: false, seatCount: 1 });
    await mobile.close();
    await adminFlow(browser, baseUrl, MOBILE_DIR, 'mobile', admin, { width: 360, height: 800 }, true);

    writeFileSync(DIAG_PATH, `${JSON.stringify({ generatedAt: new Date().toISOString(), pages: diagnostics }, null, 2)}\n`);
    const problems = diagnostics.filter(
      (d) =>
        d.overflowX > 1 ||
        d.offenders.length > 0 ||
        d.latinWords.length > 0 ||
        d.consoleErrors.length > 0 ||
        d.lang !== 'fa' ||
        d.dir !== 'rtl',
    );
    console.log(`visual-qa done: ${diagnostics.length} pages captured, ${problems.length} with diagnostics to review`);
    for (const p of problems) {
      console.log(
        `  [review] ${p.viewport}/${p.page}: overflowX=${p.overflowX} offenders=${p.offenders.length} latinWords=${p.latinWords.length} consoleErrors=${p.consoleErrors.length} lang=${p.lang} dir=${p.dir}`,
      );
    }
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    if (server) await stopServer(server);
    removeTempDatabase(databasePath);
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('visual-qa failed:', error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
