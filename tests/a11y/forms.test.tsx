// @vitest-environment jsdom
// @R53 @R54 — form primitives: Field/Input label + hint + error wiring (aria-describedby,
// aria-invalid), PasswordInput show/hide toggle with autocomplete, ErrorSummary role=alert links,
// Button loading state, Tabs keyboard navigation, Dialog focus management.
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ErrorSummary } from '../../src/web/src/components/ErrorSummary';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Field,
  Input,
  PasswordInput,
  Select,
  Tabs,
  Textarea,
} from '../../src/web/src/components/ui';
import { HIDE_PASSWORD_LABEL, SHOW_PASSWORD_LABEL } from '../../src/web/src/components/ui/PasswordInput';

afterEach(() => {
  cleanup();
});

describe('Field + Input wiring (@R53)', () => {
  it('associates the label, hint and error via ids, aria-describedby and aria-invalid', () => {
    render(
      <Field label="ایمیل" hint="نشانی دانشگاهی خود را وارد کنید." error="ایمیل درست نیست." required>
        <Input name="email" type="email" autoComplete="email" />
      </Field>,
    );

    // Accessible name comes from the label; the aria-hidden required marker is not announced.
    const input = screen.getByRole('textbox', { name: 'ایمیل' });
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toHaveAttribute('autocomplete', 'email');
    expect(input).toBeRequired();
    expect(input).toHaveAttribute('aria-invalid', 'true');

    const describedBy = input.getAttribute('aria-describedby') ?? '';
    const ids = describedBy.split(' ').filter(Boolean);
    expect(ids).toHaveLength(2);
    const hint = document.getElementById(ids[0]!);
    const error = document.getElementById(ids[1]!);
    expect(hint).toHaveTextContent('نشانی دانشگاهی خود را وارد کنید.');
    expect(error).toHaveTextContent('ایمیل درست نیست.');

    // The label's htmlFor matches the control id.
    const label = document.querySelector('label');
    expect(label).toHaveAttribute('for', input.id);
  });

  it('omits aria-invalid and error wiring when there is no error', () => {
    render(
      <Field label="نام" hint="نام و نام خانوادگی">
        <Input name="name" autoComplete="name" />
      </Field>,
    );
    const input = screen.getByLabelText('نام');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toBeRequired();
    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)).toHaveTextContent('نام و نام خانوادگی');
  });

  it('passes dir="ltr" and numeric hints through for card/Latin inputs', () => {
    render(
      <Field label="شماره کارت">
        <Input dir="ltr" inputMode="numeric" autoComplete="cc-number" code />
      </Field>,
    );
    const input = screen.getByLabelText('شماره کارت');
    expect(input).toHaveAttribute('dir', 'ltr');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(input).toHaveClass('input', 'input--code');
  });

  it('works with Textarea and Select and honours explicit ids', () => {
    render(
      <>
        <Field label="توضیحات" id="desc" error="توضیحات لازم است.">
          <Textarea name="description" rows={3} />
        </Field>
        <Field label="دسته‌بندی" id="cat">
          <Select name="category" defaultValue="workshop">
            <option value="workshop">کارگاه</option>
            <option value="talk">نشست</option>
          </Select>
        </Field>
      </>,
    );
    const textarea = screen.getByLabelText('توضیحات');
    expect(textarea).toHaveAttribute('id', 'desc');
    expect(textarea).toHaveAttribute('aria-invalid', 'true');
    expect(textarea.getAttribute('aria-describedby')).toBe('desc-error');
    expect(document.getElementById('desc-error')).toHaveTextContent('توضیحات لازم است.');

    const select = screen.getByLabelText('دسته‌بندی');
    expect(select).toHaveAttribute('id', 'cat');
    expect(select.tagName).toBe('SELECT');
  });

  it('supports the render-prop form for custom controls', () => {
    render(
      <Field label="کد پیگیری" error="کد پیگیری نادرست است.">
        {(props) => <input {...props} data-testid="custom" />}
      </Field>,
    );
    const input = screen.getByLabelText('کد پیگیری');
    expect(input).toHaveAttribute('data-testid', 'custom');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toMatch(/-error$/);
  });
});

describe('PasswordInput show/hide toggle (@R54)', () => {
  it('switches password ↔ text, updates aria-pressed and label, keeps autocomplete and value', async () => {
    const user = userEvent.setup();
    render(
      <Field label="رمز عبور" hint="حداقل ۸ نویسه">
        <PasswordInput autoComplete="current-password" defaultValue="Secret123" />
      </Field>,
    );

    const input = screen.getByLabelText('رمز عبور');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAttribute('autocomplete', 'current-password');

    const toggle = screen.getByRole('button', { name: SHOW_PASSWORD_LABEL });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveAttribute('aria-controls', input.id);

    await user.click(toggle);
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveValue('Secret123');
    const hide = screen.getByRole('button', { name: HIDE_PASSWORD_LABEL });
    expect(hide).toHaveAttribute('aria-pressed', 'true');
    // Focus stays on the toggle so keyboard users can toggle back immediately.
    expect(hide).toHaveFocus();

    await user.click(hide);
    expect(input).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: SHOW_PASSWORD_LABEL })).toHaveAttribute('aria-pressed', 'false');
  });

  it('passes autocomplete="new-password" through for registration', () => {
    render(
      <Field label="رمز عبور جدید">
        <PasswordInput autoComplete="new-password" />
      </Field>,
    );
    expect(screen.getByLabelText('رمز عبور جدید')).toHaveAttribute('autocomplete', 'new-password');
  });
});

describe('ErrorSummary (@R53)', () => {
  it('has role="alert" and links each message to its field id', () => {
    render(
      <>
        <ErrorSummary
          errors={[
            { field: 'email', message: 'ایمیل را درست وارد کنید.' },
            { field: 'password', message: 'رمز عبور حداقل ۸ نویسه است.' },
          ]}
        />
        <Field label="ایمیل" id="email" error="ایمیل را درست وارد کنید.">
          <Input />
        </Field>
        <Field label="رمز عبور" id="password" error="رمز عبور حداقل ۸ نویسه است.">
          <Input type="password" />
        </Field>
      </>,
    );

    const summary = screen.getByRole('alert');
    expect(summary).toHaveClass('error-summary');
    expect(summary).toHaveAttribute('tabindex', '-1');
    const links = within(summary).getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', '#email');
    expect(links[1]).toHaveAttribute('href', '#password');
    // Each link target exists in the document.
    expect(document.getElementById('email')).not.toBeNull();
    expect(document.getElementById('password')).not.toBeNull();
  });

  // WCAG 2.2 AA 2.5.8 target-size: jsdom cannot measure layout, so pin the source-level rules
  // in the style of tokens.test.ts. Summary links are ≥24px tall and the list has a gap.
  it('styles summary links as ≥24px targets with spacing (@R53 @R54)', () => {
    // File-relative ROOT in the style of tests/a11y/tokens.test.ts: under the jsdom environment
    // import.meta.url is an http:// base, so use import.meta.dirname (vite-node / Node ≥ 20.11).
    const ROOT = `${resolve(import.meta.dirname, '..', '..')}${sep}`;
    const componentsCss = readFileSync(`${ROOT}src/web/src/styles/components.css`, 'utf8');
    const linkRule = componentsCss.match(/\.error-summary a\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(linkRule).toMatch(/display:\s*inline-flex/);
    expect(linkRule).toMatch(/align-items:\s*center/);
    expect(linkRule).toMatch(/padding-block:\s*2px/);
    const minSize = linkRule.match(/min-(?:block|inline)-size:\s*(\d+(?:\.\d+)?)px/);
    expect(minSize, '.error-summary a must declare a min-block-size').not.toBeNull();
    expect(Number(minSize![1])).toBeGreaterThanOrEqual(24);

    const listRule = componentsCss.match(/\.error-summary ul\s*\{([^}]*)\}/)?.[1] ?? '';
    // gap: var(--space-1) = 4px between adjacent link targets.
    expect(listRule).toMatch(/gap:\s*(?:var\(--space-1\)|4px)/);
  });
});

describe('Button loading state', () => {
  it('sets aria-busy and disabled while loading and renders a spinner', () => {
    render(<Button loading variant="primary">در حال ورود…</Button>);
    const button = screen.getByRole('button', { name: 'در حال ورود…' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button.querySelector('.btn__spinner')).not.toBeNull();
  });

  it('defaults to type="button" and maps variant/size to classes', () => {
    render(
      <Button variant="danger" size="sm" onClick={() => undefined}>
        لغو رزرو
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'لغو رزرو' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass('btn', 'btn--danger', 'btn--sm');
    expect(button).not.toHaveAttribute('aria-busy');
  });
});

describe('Tabs keyboard navigation', () => {
  const items = [
    { id: 'login', label: 'ورود', content: <p>فرم ورود</p> },
    { id: 'register', label: 'ثبت‌نام', content: <p>فرم ثبت‌نام</p> },
    { id: 'recover', label: 'بازیابی', content: <p>فرم بازیابی</p> },
  ];

  it('exposes tablist/tab/tabpanel with aria-selected, aria-controls and roving tabindex', () => {
    render(<Tabs items={items} ariaLabel="ورود یا ثبت‌نام" defaultValue="login" />);

    const tablist = screen.getByRole('tablist', { name: 'ورود یا ثبت‌نام' });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '0');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false');
    expect(tabs[1]).toHaveAttribute('tabindex', '-1');

    const panel = screen.getByRole('tabpanel', { name: 'ورود' });
    expect(panel).toBeVisible();
    expect(panel).toHaveTextContent('فرم ورود');
    expect(tabs[0]).toHaveAttribute('aria-controls', panel.id);
    expect(panel).toHaveAttribute('aria-labelledby', tabs[0]!.id);
    expect(screen.queryByText('فرم ثبت‌نام')).not.toBeInTheDocument();
  });

  it('moves and selects with RTL arrows, Home and End', async () => {
    const user = userEvent.setup();
    render(<Tabs items={items} ariaLabel="ورود یا ثبت‌نام" defaultValue="login" />);

    const tabs = screen.getAllByRole('tab');
    tabs[0]!.focus();

    // RTL: ArrowLeft = next tab.
    await user.keyboard('{ArrowLeft}');
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'ثبت‌نام' })).toBeVisible();

    await user.keyboard('{ArrowLeft}');
    expect(tabs[2]).toHaveFocus();
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');

    // Wraps around to the first tab.
    await user.keyboard('{ArrowLeft}');
    expect(tabs[0]).toHaveFocus();

    // ArrowRight = previous (wraps to last).
    await user.keyboard('{ArrowRight}');
    expect(tabs[2]).toHaveFocus();

    await user.keyboard('{Home}');
    expect(tabs[0]).toHaveFocus();
    await user.keyboard('{End}');
    expect(tabs[2]).toHaveFocus();
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
  });
});

describe('Dialog focus management', () => {
  function Harness({ onClose }: { onClose?: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <div>
        <button type="button" onClick={() => setOpen(true)}>
          لغو رویداد
        </button>
        <Dialog
          open={open}
          onClose={() => {
            setOpen(false);
            onClose?.();
          }}
          title="لغو رویداد «همایش»"
          actions={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                انصراف
              </Button>
              <Button variant="danger" onClick={() => setOpen(false)}>
                تأیید لغو
              </Button>
            </>
          }
        >
          <p>با لغو رویداد، همه رزروها آزاد و پرداخت‌ها بازپرداخت می‌شوند.</p>
        </Dialog>
      </div>
    );
  }

  it('opens with role="dialog", aria-modal, accessible name and focus inside', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'لغو رویداد' }));

    const dialog = screen.getByRole('dialog', { name: 'لغو رویداد «همایش»' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByText('با لغو رویداد، همه رزروها آزاد و پرداخت‌ها بازپرداخت می‌شوند.')).toBeVisible();
  });

  it('closes on Escape and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const trigger = screen.getByRole('button', { name: 'لغو رویداد' });
    await user.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('traps Tab inside the dialog', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'لغو رویداد' }));
    const dialog = screen.getByRole('dialog');

    const confirm = screen.getByRole('button', { name: 'تأیید لغو' });
    confirm.focus();
    await user.tab();
    // Wraps to the first focusable element inside the dialog (the close button).
    const close = screen.getByRole('button', { name: 'بستن' });
    expect(close).toHaveFocus();
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Shift+Tab from the first wraps back to the last.
    await user.tab({ shift: true });
    expect(confirm).toHaveFocus();
  });

  it('closes on backdrop click (and returns focus to the trigger)', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'لغو رویداد' });
    await user.click(trigger);
    const backdrop = screen.getByTestId('dialog-backdrop');
    fireEvent.mouseDown(backdrop);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

describe('Alert and Badge primitives', () => {
  it('renders error alerts as role="alert" and info/success as role="status"', () => {
    render(
      <>
        <Alert variant="error" title="خطا در ذخیره" onDismiss={() => undefined}>
          دوباره تلاش کنید.
        </Alert>
        <Alert variant="success">تغییرات ذخیره شد.</Alert>
        <Alert variant="info">اطلاع‌رسانی</Alert>
      </>,
    );
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent('خطا در ذخیره');
    expect(alerts[0]).toHaveClass('alert', 'alert--error');
    expect(within(alerts[0]!).getByRole('button', { name: 'بستن پیام' })).toBeInTheDocument();
    expect(screen.getAllByRole('status')).toHaveLength(2);
  });

  it('maps Badge tone to the badge modifier class', () => {
    render(
      <>
        <Badge tone="success">پرداخت‌شده</Badge>
        <Badge tone="warning">در انتظار</Badge>
        <Badge tone="danger">ناموفق</Badge>
      </>,
    );
    expect(screen.getByText('پرداخت‌شده')).toHaveClass('badge', 'badge--success');
    expect(screen.getByText('در انتظار')).toHaveClass('badge', 'badge--warning');
    expect(screen.getByText('ناموفق')).toHaveClass('badge', 'badge--danger');
  });
});
