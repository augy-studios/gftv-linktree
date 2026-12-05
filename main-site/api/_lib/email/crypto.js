// Tokens, hashes and the emailed codes. Node's own crypto only: no package.
//
//   link tokens, flow tokens,   32 random bytes each, stored as SHA-256: a
//   the browser cookie          fast hash is enough for that much entropy,
//                               and a lookup stays one index hit.
//   six-digit codes             scrypt with a random salt: a million
//                               possible codes is few enough that a fast
//                               hash would fall to a table.

import { randomBytes, createHash, timingSafeEqual, scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const KEY_BYTES = 32;

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

// Compares two strings in constant time.
export function safeEqual(left, right) {
  const leftBytes = Buffer.from(String(left), 'utf8');
  const rightBytes = Buffer.from(String(right), 'utf8');
  if (leftBytes.length !== rightBytes.length) {
    return false;
  }
  return timingSafeEqual(leftBytes, rightBytes);
}

// Six digits, every value equally likely: 4,294,000,000 is the largest
// multiple of a million below 2^32, and values from there up are drawn again.
export function randomDigits() {
  let value;
  do {
    value = randomBytes(4).readUInt32BE(0);
  } while (value >= 4294000000);
  return String(value % 1000000).padStart(6, '0');
}

// "s1:<salt>:<key>", both base64url.
export async function hashCode(code) {
  const salt = randomBytes(16);
  const key = await scrypt(String(code), salt, KEY_BYTES);
  return `s1:${salt.toString('base64url')}:${key.toString('base64url')}`;
}

export async function codeMatches(code, stored) {
  if (typeof stored !== 'string') {
    return false;
  }
  const [version, salt, expected] = stored.split(':');
  if (version !== 's1' || !salt || !expected) {
    return false;
  }
  const expectedBytes = Buffer.from(expected, 'base64url');
  const key = await scrypt(String(code), Buffer.from(salt, 'base64url'), KEY_BYTES);
  if (expectedBytes.length !== key.length) {
    return false;
  }
  return timingSafeEqual(key, expectedBytes);
}
