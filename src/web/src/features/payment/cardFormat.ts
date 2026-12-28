// Pure card-form helpers for the simulated gateway (R24, R25, R50).
// - Inputs accept Persian (۰-۹) and Arabic-Indic (٠-٩) digits and normalise to Latin before
//   formatting/validation/sending, so the server only ever sees Latin-digit card data.
// - Card data lives only in React state for the lifetime of the attempt and is never written to
//   storage or logged.
import {
  CARD_NUMBER_DIGITS,
  CARDHOLDER_NAME_MAX,
  CARDHOLDER_NAME_MIN,
  CVV2_MAX_DIGITS,
  CVV2_MIN_DIGITS,
} from '@shared/constants';
import type { ErrorField } from '@shared/error-codes';

import type { PaymentAttemptCreateRequest } from '../../api/types.gen';
import { normalizeDigits } from '../../lib/format';

export type CardField = 'cardNumber' | 'expiry' | 'cvv2' | 'cardholderName';

export const CARD_FIELD_ORDER: readonly CardField[] = [
  'cardNumber',
  'expiry',
  'cvv2',
  'cardholderName',
];

/** DOM ids match the API field names so ErrorSummary anchors resolve to the inputs. */
export const CARD_FIELD_IDS: Record<CardField, string> = {
  cardNumber: 'cardNumber',
  expiry: 'expiry',
  cvv2: 'cvv2',
  cardholderName: 'cardholderName',
};

export type CardFieldErrors = Partial<Record<CardField, string>>;

/** Client-side messages mirror the server schema messages (src/shared/schemas.ts). */
export const CARD_ERROR_MESSAGES: Record<CardField, string> = {
  cardNumber: 'شماره کارت باید ۱۶ رقم باشد.',
  expiry: 'تاریخ انقضا باید به شکل MM/YY و در آینده باشد.',
  cvv2: 'کد امنیتی CVV2 باید ۲ تا ۴ رقم باشد.',
  cardholderName: 'نام دارنده کارت باید بین ۲ تا ۸۰ نویسه باشد.',
};

export interface CardFormValues {
  cardNumber: string;
  expiry: string;
  cvv2: string;
  cardholderName: string;
}

const EXPIRY_RE = /^(0[1-9]|1[0-2])\/(\d{2})$/;
const CVV2_RE = new RegExp(`^[0-9]{${CVV2_MIN_DIGITS},${CVV2_MAX_DIGITS}}$`);

/** Normalised Latin digits only, capped at 16. */
export function cardDigits(value: string): string {
  return normalizeDigits(value).replace(/\D/g, '').slice(0, CARD_NUMBER_DIGITS);
}

/** Groups Latin card digits 4-4-4-4 while typing: 424242 → «4242 42». */
export function formatCardNumber(value: string): string {
  return cardDigits(value).replace(/(\d{4})(?=\d)/g, '$1 ');
}

/** Normalised Latin digits for expiry, capped at 4: «۱۲/۳۴» → «12/34». */
export function expiryDigits(value: string): string {
  return normalizeDigits(value).replace(/\D/g, '').slice(0, 4);
}

/** Auto-inserts the slash: 1234 → «12/34». */
export function formatExpiry(value: string): string {
  const digits = expiryDigits(value);
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

/** Normalised Latin CVV digits, capped at 4. */
export function formatCvv(value: string): string {
  return normalizeDigits(value).replace(/\D/g, '').slice(0, CVV2_MAX_DIGITS);
}

/** Same rule as the server (UTC year/month): MM/YY must not be in the past. */
export function isExpiryNotPast(expiry: string, now: Date = new Date()): boolean {
  const match = EXPIRY_RE.exec(expiry);
  if (!match) return false;
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  const nowYear = now.getUTCFullYear();
  const nowMonth = now.getUTCMonth() + 1;
  return year > nowYear || (year === nowYear && month >= nowMonth);
}

/** Validates the whole card form; returns an empty object when valid. */
export function validateCardForm(
  values: CardFormValues,
  now: Date = new Date(),
): CardFieldErrors {
  const errors: CardFieldErrors = {};

  const digits = cardDigits(values.cardNumber);
  if (!new RegExp(`^[0-9]{${CARD_NUMBER_DIGITS}}$`).test(digits)) {
    errors.cardNumber = CARD_ERROR_MESSAGES.cardNumber;
  }

  if (!EXPIRY_RE.test(values.expiry) || !isExpiryNotPast(values.expiry, now)) {
    errors.expiry = CARD_ERROR_MESSAGES.expiry;
  }

  if (!CVV2_RE.test(values.cvv2)) {
    errors.cvv2 = CARD_ERROR_MESSAGES.cvv2;
  }

  const name = values.cardholderName.trim();
  if (name.length < CARDHOLDER_NAME_MIN || name.length > CARDHOLDER_NAME_MAX) {
    errors.cardholderName = CARD_ERROR_MESSAGES.cardholderName;
  }

  return errors;
}

export function hasCardErrors(errors: CardFieldErrors): boolean {
  return CARD_FIELD_ORDER.some((field) => Boolean(errors[field]));
}

/** Builds the exact POST /payment-attempts body (Latin digits, trimmed name, no spaces). */
export function toAttemptPayload(values: CardFormValues): PaymentAttemptCreateRequest {
  return {
    cardNumber: cardDigits(values.cardNumber),
    expiry: values.expiry,
    cvv2: formatCvv(values.cvv2),
    cardholderName: values.cardholderName.trim(),
  };
}

/** Splits a 422 VALIDATION_FAILED `fields` list into known card fields and leftover messages. */
export function mapServerFieldErrors(fields: readonly ErrorField[]): {
  fieldErrors: CardFieldErrors;
  extras: string[];
} {
  const fieldErrors: CardFieldErrors = {};
  const extras: string[] = [];
  for (const item of fields) {
    if (
      item.field === 'cardNumber' ||
      item.field === 'expiry' ||
      item.field === 'cvv2' ||
      item.field === 'cardholderName'
    ) {
      fieldErrors[item.field] = item.message;
    } else {
      extras.push(item.message);
    }
  }
  return { fieldErrors, extras };
}
