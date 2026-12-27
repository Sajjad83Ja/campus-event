// Ids, opaque tokens, hashes and ticket codes (design §3, §6, §7).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  TICKET_CODE_ALPHABET,
  TICKET_CODE_LENGTH,
  TICKET_CODE_RANDOM_BYTES,
  isUuidV4,
} from '@shared/constants';

/** UUID v4 (crypto.randomUUID). */
export function newId(): string {
  return randomUUID();
}

/** True for a canonical UUID v4 string (all ids in the system). */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && isUuidV4(value);
}

/** URL-safe opaque token: `bytes` random bytes, base64url (default 32 bytes = 256 bits). */
export function generateToken(bytes = 32): string {
  if (!Number.isInteger(bytes) || bytes < 1) {
    throw new RangeError('generateToken: bytes must be a positive integer');
  }
  return randomBytes(bytes).toString('base64url');
}

/** Lowercase hex SHA-256 of a UTF-8 string (session id, idempotency request hash). */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** 24-char RFC 4648 base32 code from 15 random bytes (120 bits), alphabet A-Z2-7 (R26). */
export function generateTicketCode(): string {
  const bytes = randomBytes(TICKET_CODE_RANDOM_BYTES);
  let code = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      code += TICKET_CODE_ALPHABET.charAt((buffer >>> bits) & 31);
    }
    buffer &= (1 << bits) - 1;
  }
  if (code.length !== TICKET_CODE_LENGTH) {
    throw new Error('generateTicketCode: unexpected code length');
  }
  return code;
}
