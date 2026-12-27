// @vitest-environment jsdom
// @R52 @R53 — axe-core structural audit of the B6 fixtures: SeatMap grid, form primitives with
// ErrorSummary, Button/Alert/Badge/Tabs set, and Countdown. Colour contrast is verified
// numerically in tokens.test.ts (jsdom has no layout/canvas, so axe's color-contrast rule is
// disabled here).
import '@testing-library/jest-dom/vitest';
import axe from 'axe-core';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { Countdown } from '../../src/web/src/components/Countdown';
import { ErrorSummary } from '../../src/web/src/components/ErrorSummary';
import { SeatMap, type SeatMapSeat } from '../../src/web/src/components/SeatMap';
import {
  Alert,
  Badge,
  Button,
  Field,
  Input,
  PasswordInput,
  Tabs,
  Textarea,
} from '../../src/web/src/components/ui';

beforeAll(() => {
  document.documentElement.setAttribute('lang', 'fa');
  document.documentElement.setAttribute('dir', 'rtl');
});

afterEach(() => {
  cleanup();
});

const AXE_OPTIONS: axe.RunOptions = {
  rules: {
    // jsdom has no layout engine or canvas; contrast is asserted in tokens.test.ts instead.
    'color-contrast': { enabled: false },
    // Region rule expects content to sit in landmarks; fixtures are wrapped in <main>.
  },
};

async function audit(container: HTMLElement): Promise<axe.Result[]> {
  const results = await axe.run(container, AXE_OPTIONS);
  return results.violations;
}

function formatViolations(violations: axe.Result[]): string {
  return violations
    .map((v) => `${v.id} (${v.impact}): ${v.help} -> ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
    .join('\n');
}

const SEATS: SeatMapSeat[] = [
  { id: 'a1', label: 'A1', rowLabel: 'A', seatNumber: 1, status: 'available' },
  { id: 'a2', label: 'A2', rowLabel: 'A', seatNumber: 2, status: 'held' },
  { id: 'a3', label: 'A3', rowLabel: 'A', seatNumber: 3, status: 'sold' },
  { id: 'a4', label: 'A4', rowLabel: 'A', seatNumber: 4, status: 'available' },
  { id: 'b1', label: 'B1', rowLabel: 'B', seatNumber: 1, status: 'available' },
  { id: 'b2', label: 'B2', rowLabel: 'B', seatNumber: 2, status: 'available' },
  { id: 'b3', label: 'B3', rowLabel: 'B', seatNumber: 3, status: 'available' },
  { id: 'b4', label: 'B4', rowLabel: 'B', seatNumber: 4, status: 'sold' },
  { id: 'c1', label: 'C1', rowLabel: 'C', seatNumber: 1, status: 'available' },
  { id: 'c2', label: 'C2', rowLabel: 'C', seatNumber: 2, status: 'available' },
  { id: 'c3', label: 'C3', rowLabel: 'C', seatNumber: 3, status: 'held' },
  { id: 'c4', label: 'C4', rowLabel: 'C', seatNumber: 4, status: 'available' },
];

describe('axe structural audit', () => {
  it('SeatMap fixture has zero violations', async () => {
    const { container } = render(
      <main>
        <h1>انتخاب صندلی</h1>
        <SeatMap seats={SEATS} selectedIds={['a1']} onToggle={() => undefined} maxSelectable={4} />
      </main>,
    );
    const violations = await audit(container);
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('form fixture (Field, Input, PasswordInput, Textarea, ErrorSummary) has zero violations', async () => {
    const { container } = render(
      <main>
        <h1>ورود به حساب</h1>
        <ErrorSummary errors={[{ field: 'email', message: 'ایمیل را درست وارد کنید.' }]} />
        <form noValidate>
          <Field label="ایمیل" id="email" hint="نشانی دانشگاهی" error="ایمیل را درست وارد کنید." required>
            <Input type="email" dir="ltr" autoComplete="email" />
          </Field>
          <Field label="رمز عبور" id="password" required>
            <PasswordInput autoComplete="current-password" />
          </Field>
          <Field label="توضیحات" id="notes" hint="اختیاری">
            <Textarea rows={3} />
          </Field>
          <Button type="submit" variant="primary">
            ورود
          </Button>
        </form>
      </main>,
    );
    const violations = await audit(container);
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('primitives fixture (Button, Alert, Badge, Tabs) has zero violations', async () => {
    const { container } = render(
      <main>
        <h1>مدیریت رویداد</h1>
        <Alert variant="warning" title="مهلت نزدیک است">
          کمتر از دو دقیقه تا پایان مهلت رزرو باقی مانده است.
        </Alert>
        <Alert variant="error" onDismiss={() => undefined}>
          ذخیره تغییرات ناموفق بود.
        </Alert>
        <div>
          <Badge tone="success">پرداخت‌شده</Badge>
          <Badge tone="warning">در انتظار</Badge>
          <Badge tone="danger">ناموفق</Badge>
          <Badge tone="info">فعال</Badge>
        </div>
        <div>
          <Button variant="primary">ثبت‌نام</Button>
          <Button variant="secondary">انصراف</Button>
          <Button variant="ghost" size="sm">
            ویرایش
          </Button>
          <Button variant="danger" loading>
            در حال لغو…
          </Button>
        </div>
        <Tabs
          ariaLabel="بخش‌های رویداد"
          defaultValue="details"
          items={[
            { id: 'details', label: 'جزئیات', content: <p>توضیح رویداد</p> },
            { id: 'tickets', label: 'بلیت‌ها', content: <p>فهرست بلیت‌ها</p> },
          ]}
        />
      </main>,
    );
    const violations = await audit(container);
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('Countdown fixture (running and expired) has zero violations', async () => {
    const now = Date.now();
    const { container } = render(
      <main>
        <h1>پرداخت</h1>
        <Countdown expiresAt={new Date(now + 95_000).toISOString()} serverNow={() => now} />
        <Countdown expiresAt={new Date(now - 1_000).toISOString()} serverNow={() => now} />
      </main>,
    );
    const violations = await audit(container);
    expect(violations, formatViolations(violations)).toEqual([]);
  });
});
