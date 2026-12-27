// CSRF double-submit token helpers (design §6, R8).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Random CSRF token: 256 bits, base64url (stored in the JS-readable `csrf` cookie). */
export function generateCsrfToken(bytes = 32): string {
  if (!Number.isInteger(bytes) || bytes < 1) {
    throw new RangeError('generateCsrfToken: bytes must be a positive integer');
  }
  return randomBytes(bytes).toString('base64url');
}

/**
 * Constant-time string comparison. Both inputs are hashed with SHA-256 first so the comparison
 * always runs over equal-length buffers and does not leak input length timing.
 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a, 'utf8').digest();
  const digestB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(digestA, digestB);
}
