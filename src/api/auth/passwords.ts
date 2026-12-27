// Password hashing with bcryptjs (ADR 0003, design §6; R1, R4, R47).
// Cost 12 by default (`$2b$12$`); tests may lower it through the `rounds` parameter.
// Plaintext passwords are never logged or stored.
import bcrypt from 'bcryptjs';

/** Default bcrypt cost (design §6, ADR 0003; matches db/seed.ts BCRYPT_COST). */
export const DEFAULT_BCRYPT_ROUNDS = 12;

export const MIN_BCRYPT_ROUNDS = 4;
export const MAX_BCRYPT_ROUNDS = 15;

/**
 * Fixed cost-12 bcrypt hash used to equalise timing when a login email is unknown (R4).
 * The plaintext behind it is a throwaway, non-secret string; it is never accepted as a credential
 * because unknown emails always fail with INVALID_CREDENTIALS.
 */
export const DUMMY_HASH = '$2b$12$xTVSbAC68OtZrb2NZv3xYO15ZzuRXAbVNGcxnbs2Y5Usjw.8XmTmm';

function assertRounds(rounds: number): void {
  if (!Number.isInteger(rounds) || rounds < MIN_BCRYPT_ROUNDS || rounds > MAX_BCRYPT_ROUNDS) {
    throw new RangeError(
      `hashPassword: rounds must be an integer between ${MIN_BCRYPT_ROUNDS} and ${MAX_BCRYPT_ROUNDS}`,
    );
  }
}

/** Hashes a plaintext password with bcryptjs. Default cost 12 (`$2b$12$` prefix). */
export function hashPassword(plain: string, rounds: number = DEFAULT_BCRYPT_ROUNDS): string {
  assertRounds(rounds);
  return bcrypt.hashSync(plain, rounds);
}

/** Constant-time bcrypt comparison. Malformed hashes fail closed (false). */
export function verifyPassword(plain: string, hash: string): boolean {
  if (!hash) return false;
  try {
    return bcrypt.compareSync(plain, hash);
  } catch {
    return false;
  }
}

/**
 * Runs a dummy bcrypt comparison against DUMMY_HASH so an unknown-email login costs roughly the
 * same time as a wrong-password login (R4, no user enumeration via timing). Always returns false.
 */
export function dummyVerify(plain: string): boolean {
  try {
    return bcrypt.compareSync(plain, DUMMY_HASH);
  } catch {
    return false;
  }
}
