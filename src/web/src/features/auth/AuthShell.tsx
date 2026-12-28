// Shared auth layout (prototypes/auth.html): lapis aside + surface card with «ورود»/«ثبت‌نام»
// tabs rendered as links that keep a valid `?next=` target (R4, R5, R53, R54).
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { Alert, Skeleton } from '../../components/ui';
import { ChevronEndIcon } from '../events/icons';
import { authHref } from './authValidation';
import './auth.css';

export type AuthMode = 'login' | 'register';

export const AUTH_ASIDE_TITLE = 'صندلی‌ات را انتخاب کن، بقیه‌اش با ما.';
export const AUTH_SESSION_EXPIRED_TITLE = 'نشست شما منقضی شد؛ دوباره وارد شوید.';
export const AUTH_LOADING_TEXT = 'در حال بررسی وضعیت ورود…';
export const LOGIN_HEADING = 'ورود به حساب';
export const REGISTER_HEADING = 'ثبت‌نام';
export const AUTH_TABS_LABEL = 'ورود یا ثبت‌نام';
export const AUTH_BACK_LABEL = 'بازگشت به رویدادها';

const AUTH_POINTS = [
  'صندلی شماره‌دار؛ هیچ‌وقت دو نفر یک صندلی نمی‌گیرند.',
  'بلیت‌هایت فقط برای خودت قابل مشاهده است.',
  'پرداخت آزمایشی است؛ هیچ مبلغ واقعی کم نمی‌شود.',
] as const;

function CheckIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export interface AuthShellProps {
  mode: AuthMode;
  /** Raw `?next=` query value (null/empty when absent). */
  next: string | null;
  children: ReactNode;
}

/**
 * Per-field hint slots of the real forms, so the skeleton has the same height as the form that
 * replaces it (zero layout shift): login = email + password (no hints); register = name (no hint),
 * email + password (both carry a hint under the input).
 */
const SKELETON_FIELDS: Record<AuthMode, readonly boolean[]> = {
  login: [false, false],
  register: [false, true, true],
};

/** Placeholder shown inside the auth card while the session probe (useMe) is in flight. */
export function AuthFormSkeleton({ mode }: { mode: AuthMode }) {
  const fields = SKELETON_FIELDS[mode];
  return (
    <div className="auth-form" role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">{AUTH_LOADING_TEXT}</span>
      {fields.map((hasHint, index) => (
        <div className="auth-skeleton__field" key={index} aria-hidden="true">
          <Skeleton variant="text-short" className="auth-skeleton__label" />
          <Skeleton variant="block" className="auth-skeleton__input" />
          {hasHint ? <Skeleton variant="text-short" className="auth-skeleton__hint" /> : null}
        </div>
      ))}
      <Skeleton variant="block" className="auth-skeleton__submit" />
      <Skeleton variant="text-short" className="auth-skeleton__alt" />
    </div>
  );
}

export function AuthShell({ mode, next, children }: AuthShellProps) {
  const heading = mode === 'login' ? LOGIN_HEADING : REGISTER_HEADING;
  const showExpiredNotice = Boolean(next);
  const expiredDetail =
    mode === 'login'
      ? 'بعد از ورود به همان صفحه برمی‌گردید.'
      : 'بعد از ثبت‌نام به همان صفحه برمی‌گردید.';
  const adminLoginHref = authHref('/login', '/admin/events');

  return (
    <div className="container" data-page={mode === 'login' ? 'login' : 'register'}>
      <Link to="/" className="back-link">
        <ChevronEndIcon className="icon icon--sm" />
        {AUTH_BACK_LABEL}
      </Link>

      <div className="auth-layout">
        <aside className="auth-aside on-dark" aria-labelledby="aside-title">
          <div>
            <p className="playbill__cat auth-aside__cat">حساب دانشجویی</p>
            <h2 className="auth-aside__title" id="aside-title">
              {AUTH_ASIDE_TITLE}
            </h2>
            <p className="auth-aside__lede">
              با حساب دانشجویی، صندلی‌ها را ۱۰ دقیقه نگه می‌داری، پرداخت را در درگاه
              شبیه‌سازی‌شده انجام می‌دهی و بلیت‌هایت را همیشه در یک جا داری.
            </p>
          </div>
          <ul className="auth-points">
            {AUTH_POINTS.map((point) => (
              <li key={point}>
                <CheckIcon />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </aside>

        <section className="auth-card" aria-labelledby="auth-heading">
          {showExpiredNotice ? (
            <Alert
              variant="warning"
              role="status"
              title={AUTH_SESSION_EXPIRED_TITLE}
              className="auth-notice"
            >
              {expiredDetail}
            </Alert>
          ) : null}

          <nav className="tabs auth-tabs" aria-label={AUTH_TABS_LABEL}>
            <Link
              to={authHref('/login', next)}
              className="tab"
              aria-current={mode === 'login' ? 'page' : undefined}
            >
              ورود
            </Link>
            <Link
              to={authHref('/register', next)}
              className="tab"
              aria-current={mode === 'register' ? 'page' : undefined}
            >
              ثبت‌نام
            </Link>
          </nav>

          <h1 className="auth-form__title" id="auth-heading">
            {heading}
          </h1>

          {children}

          <p className="auth-admin-note">
            مدیر رویداد؟ <Link to={adminLoginHref}>ورود به پنل مدیریت</Link>
          </p>
        </section>
      </div>
    </div>
  );
}
