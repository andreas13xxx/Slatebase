/**
 * The token a phone sends to prove it may write into a vault. Only its SHA-256 hash is stored.
 */

import crypto from 'node:crypto'

/** Random bytes in a token (256 bit). */
const TOKEN_BYTES = 32

/** A new token: 43 URL-safe characters. */
export function generateToken(): string {
  return crypto.randomBytes(TOKEN_BYTES).toString('base64url')
}

/** Hex SHA-256 of a token. */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Compares a token with a stored hash in constant time. */
export function tokenMatches(token: string, storedHash: string): boolean {
  const given = Buffer.from(hashToken(token), 'hex')
  const stored = Buffer.from(storedHash, 'hex')
  return given.length === stored.length && crypto.timingSafeEqual(given, stored)
}
