// Client-side validation + post-auth redirect helpers for the auth pages (R1–R3, R53, R54).
// Mirrors the shared zod rules (name 2–60, email RFC-like max 254, password 8–128 letter+digit)
// with the same Persian messages as VALIDATION_MESSAGES in src/shared/schemas.ts, without
// importing zod into the web bundle. The server stays the source of truth (422 mapping).
import { EMAIL_MAX, NAME_MAX, NAME_MIN, PASSWORD_MAX, PASSWORD_MIN } from '@shared/constants';

import { toPersianDigits } from '../../lib/format';

export const AUTH_MESSAGES = {
  name: `نام باید بین ${toPersianDigits(NAME_MIN)} تا ${toPersianDigits(NAME_MAX)} نویسه باشد.`,
  email: 'ایمیل معتبر نیست.',
  emailRequired: 'ایمیل را وارد کنید.',
  password: `رمز عبور باید حداقل ${toPersianDigits(PASSWORD_MIN)} نویسه و شامل حرف و رقم باشد.`,
  passwordRequired: 'رمز عبور را وارد کنید.',
  passwordTooLong: `رمز عبور حداکثر ${toPersianDigits(PASSWORD_MAX)} نویسه است.`,
} as const;

export const LOGIN_FIELD_IDS = {
  email: 'login-email',
  password: 'login-password',
} as const;

export const REGISTER_FIELD_IDS = {
  name: 'register-name',
  email: 'register-email',
  password: 'register-password',
} as const;

export type LoginField = keyof typeof LOGIN_FIELD_IDS;
export type RegisterField = keyof typeof REGISTER_FIELD_IDS;

export const LOGIN_FIELD_ORDER: readonly LoginField[] = ['email', 'password'];
export const REGISTER_FIELD_ORDER: readonly RegisterField[] = ['name', 'email', 'password'];

export type LoginFieldErrors = Partial<Record<LoginField, string>>;
export type RegisterFieldErrors = Partial<Record<RegisterField, string>>;

export interface LoginValues {
  email: string;
  password: string;
}

export interface RegisterValues {
  name: string;
  email: string;
  password: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(value: string): string | undefined {
  const email = value.trim();
  if (!email) return AUTH_MESSAGES.emailRequired;
  if (email.length > EMAIL_MAX || email.length < 3 || !EMAIL_REGEX.test(email)) {
    return AUTH_MESSAGES.email;
  }
  return undefined;
}

/** Login password: only required + length (the server owns the credential check). */
export function validateLoginPassword(value: string): string | undefined {
  if (!value) return AUTH_MESSAGES.passwordRequired;
  if (value.length > PASSWORD_MAX) return AUTH_MESSAGES.passwordTooLong;
  return undefined;
}

/** Register password: 8–128 chars with at least one letter and one digit (R1). */
export function validateRegisterPassword(value: string): string | undefined {
  if (
    value.length < PASSWORD_MIN ||
    value.length > PASSWORD_MAX ||
    !/\p{L}/u.test(value) ||
    !/[0-9]/.test(value)
  ) {
    return AUTH_MESSAGES.password;
  }
  return undefined;
}

/** Register name: trimmed, 2–60 chars (server rule; task packet mentions 2–80, shared is 2–60). */
export function validateRegisterName(value: string): string | undefined {
  const name = value.trim();
  if (name.length < NAME_MIN || name.length > NAME_MAX) return AUTH_MESSAGES.name;
  return undefined;
}

export function validateLoginField(field: LoginField, values: LoginValues): string | undefined {
  if (field === 'email') return validateEmail(values.email);
  return validateLoginPassword(values.password);
}

export function validateRegisterField(
  field: RegisterField,
  values: RegisterValues,
): string | undefined {
  if (field === 'name') return validateRegisterName(values.name);
  if (field === 'email') return validateEmail(values.email);
  return validateRegisterPassword(values.password);
}

export function validateLogin(values: LoginValues): LoginFieldErrors {
  const errors: LoginFieldErrors = {};
  for (const field of LOGIN_FIELD_ORDER) {
    const message = validateLoginField(field, values);
    if (message) errors[field] = message;
  }
  return errors;
}

export function validateRegister(values: RegisterValues): RegisterFieldErrors {
  const errors: RegisterFieldErrors = {};
  for (const field of REGISTER_FIELD_ORDER) {
    const message = validateRegisterField(field, values);
    if (message) errors[field] = message;
  }
  return errors;
}

export function hasErrors(errors: Record<string, string | undefined>): boolean {
  return Object.values(errors).some(Boolean);
}

/** Payload trims: email lowercased + trimmed, name trimmed; passwords are never trimmed. */
export function toLoginPayload(values: LoginValues): LoginValues {
  return { email: values.email.trim().toLowerCase(), password: values.password };
}

export function toRegisterPayload(values: RegisterValues): RegisterValues {
  return {
    name: values.name.trim(),
    email: values.email.trim().toLowerCase(),
    password: values.password,
  };
}

// ---------------------------------------------------------------------------
// Post-auth redirects (R4, R5, R53)
// ---------------------------------------------------------------------------

export const DEFAULT_STUDENT_PATH = '/tickets';
export const DEFAULT_ADMIN_PATH = '/admin/events';

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

/**
 * Only same-origin absolute paths are allowed as `?next=` targets:
 * must start with a single `/`, must not be protocol-relative (`//host`), must not contain
 * backslashes or control characters, and must not point back at the auth pages (loop guard).
 */
export function sanitizeNextPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value.startsWith('/')) return null;
  if (value.startsWith('//') || value.startsWith('/\\')) return null;
  if (value.includes('\\') || CONTROL_CHARS_RE.test(value)) return null;
  const pathname = (value.split(/[?#]/, 1)[0] ?? '').toLowerCase();
  if (
    pathname === '/login' ||
    pathname === '/register' ||
    pathname.startsWith('/login/') ||
    pathname.startsWith('/register/')
  ) {
    return null;
  }
  return value;
}

export function defaultPathForRole(role: string | null | undefined): string {
  return role === 'admin' ? DEFAULT_ADMIN_PATH : DEFAULT_STUDENT_PATH;
}

/** Where to send the user after a successful login/registration. */
export function postAuthDestination(
  next: string | null | undefined,
  role: string | null | undefined,
): string {
  return sanitizeNextPath(next) ?? defaultPathForRole(role);
}

/** Link href for the login/register tabs that keeps a valid `?next=` target. */
export function authHref(basePath: '/login' | '/register', next: string | null | undefined): string {
  const safeNext = sanitizeNextPath(next);
  return safeNext ? `${basePath}?next=${encodeURIComponent(safeNext)}` : basePath;
}
