/**
 * Centralized client IP extraction with trusted proxy support.
 *
 * When Slatebase runs behind a reverse proxy (Nginx, Caddy, Traefik),
 * the direct connection IP is the proxy's address. The real client IP
 * is forwarded in the `X-Forwarded-For` header.
 *
 * This module only trusts `X-Forwarded-For` if the direct connection
 * comes from a configured trusted proxy address. Otherwise, it uses
 * the socket's remote address to prevent header spoofing.
 */

import type { Context, Next } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'

// ─── Types ───────────────────────────────────────────────────────────────────

export interface TrustedProxyConfig {
  /** List of trusted proxy IP addresses or CIDR ranges. Empty = trust none. */
  readonly trustedProxies: readonly string[]
}

// ─── CIDR Matching ───────────────────────────────────────────────────────────

/**
 * Parses a CIDR notation string into a base address (as number) and mask.
 * Supports IPv4 only. Returns null for invalid input.
 */
function parseCidr(cidr: string): { base: number; mask: number } | null {
  const parts = cidr.split('/')
  const ip = parts[0]
  const prefixStr = parts[1]

  if (ip === undefined) return null

  const ipNum = ipv4ToNumber(ip)
  if (ipNum === null) return null

  if (prefixStr === undefined) {
    // No prefix = exact match (/32)
    return { base: ipNum, mask: 0xffffffff }
  }

  const prefix = parseInt(prefixStr, 10)
  if (isNaN(prefix) || prefix < 0 || prefix > 32) return null

  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0
  return { base: (ipNum & mask) >>> 0, mask }
}

/**
 * Converts an IPv4 address string to a 32-bit unsigned integer.
 * Returns null for invalid addresses.
 *
 * Octets are validated strictly: each must be 1–3 decimal digits with no
 * leading zero (except the literal "0"), in 0–255. `parseInt` alone is too
 * lenient here — it accepts `"010"` (→10) and `"25abc"` (→25), and a
 * non-canonical octet that still parses could flip trusted-proxy matching,
 * letting a client spoof X-Forwarded-For / X-Forwarded-Proto (rate-limit key
 * spoofing and a wrong Secure-cookie decision).
 */
const OCTET_RE = /^(0|[1-9][0-9]{0,2})$/

function ipv4ToNumber(ip: string): number | null {
  const octets = ip.split('.')
  if (octets.length !== 4) return null

  let result = 0
  for (const octet of octets) {
    if (!OCTET_RE.test(octet)) return null
    const num = parseInt(octet, 10)
    if (num > 255) return null
    result = (result << 8) | num
  }
  return result >>> 0
}

/**
 * Checks if an IP address matches a trusted proxy entry.
 * Supports exact match and CIDR notation (IPv4 only).
 * IPv6 loopback (::1) is matched against 127.0.0.1 for convenience.
 */
function matchesTrustedProxy(clientIp: string, proxyEntry: string): boolean {
  // Normalize IPv4-mapped IPv6 (`::ffff:172.19.0.3`, what a dual-stack socket reports)
  const unmapped = clientIp.toLowerCase().startsWith('::ffff:') && clientIp.includes('.') ? clientIp.slice(7) : clientIp
  const normalizedIp = unmapped === '::1' ? '127.0.0.1' : unmapped

  // Special case: wildcard trusts everything
  if (proxyEntry === '*') return true

  // Try CIDR match
  const cidr = parseCidr(proxyEntry)
  if (cidr === null) {
    // Not a valid CIDR — try exact string match
    const normalizedEntry = proxyEntry === '::1' ? '127.0.0.1' : proxyEntry
    return normalizedIp === normalizedEntry
  }

  const ipNum = ipv4ToNumber(normalizedIp)
  if (ipNum === null) return false

  return ((ipNum & cidr.mask) >>> 0) === cidr.base
}

// ─── IP Extraction ───────────────────────────────────────────────────────────

/**
 * Gets the direct socket connection IP, or undefined if unavailable
 * (e.g. not running on a Node.js HTTP server, such as in tests).
 */
function getRemoteIp(c: Context): string | undefined {
  try {
    const connInfo = getConnInfo(c)
    return connInfo.remote.address ?? undefined
  } catch {
    return undefined
  }
}

/**
 * True if the direct connection came from a configured trusted proxy.
 * Shared by client-IP resolution and HTTPS detection (X-Forwarded-Proto) —
 * both headers are only meaningful once the immediate peer is known to be a
 * proxy we operate, otherwise a direct client could spoof either one.
 */
function isTrustedRemote(remoteIp: string | undefined, config: TrustedProxyConfig): boolean {
  if (remoteIp === undefined || config.trustedProxies.length === 0) {
    return false
  }
  return config.trustedProxies.some((proxy) => matchesTrustedProxy(remoteIp, proxy))
}

/**
 * Extracts the real client IP address from a Hono request context.
 *
 * Logic:
 * 1. Get the direct connection IP from the socket (via getConnInfo).
 * 2. If the direct IP is in the trustedProxies list, walk X-Forwarded-For
 *    from the right and return the first entry that is not a trusted proxy.
 * 3. If not trusted, return the direct connection IP (ignoring forwarded headers).
 * 4. Fallback: '0.0.0.0' if no IP can be determined.
 *
 * Why from the right: every proxy (`$proxy_add_x_forwarded_for` in nginx,
 * Nginx Proxy Manager) APPENDS the address it saw. The leftmost entries are
 * whatever the client sent, so `X-Forwarded-For: 1.2.3.4` from the internet
 * would otherwise give each request a fresh, made-up IP and defeat every
 * per-IP limit (login, OwnTracks lockout, share unlock). Only the entries our
 * own proxies appended can be trusted, and the first one written by an
 * untrusted hop is the real client.
 *
 * @param c - Hono request context
 * @param config - Trusted proxy configuration
 * @returns The resolved client IP address
 */
export function getClientIp(c: Context, config: TrustedProxyConfig): string {
  const remoteIp = getRemoteIp(c)

  if (isTrustedRemote(remoteIp, config)) {
    const forwarded = c.req.header('X-Forwarded-For')
    if (forwarded !== undefined && forwarded.length > 0) {
      const hops = forwarded.split(',').map((hop) => hop.trim()).filter((hop) => hop.length > 0)
      // `*` trusts every address, so walking would always end at the
      // client-supplied leftmost entry. Trust only the immediate peer's word.
      const rightmost = hops[hops.length - 1]
      if (config.trustedProxies.includes('*') && rightmost !== undefined) {
        return rightmost
      }
      for (let i = hops.length - 1; i >= 0; i--) {
        const hop = hops[i]
        if (hop === undefined) continue
        if (!config.trustedProxies.some((proxy) => matchesTrustedProxy(hop, proxy))) {
          return hop
        }
      }
      // Every hop is a trusted proxy (e.g. a request from inside the proxy
      // network): the leftmost is the closest thing to a client we have.
      const leftmost = hops[0]
      if (leftmost !== undefined) {
        return leftmost
      }
    }

    // Fallback to X-Real-IP if X-Forwarded-For is absent
    const realIp = c.req.header('X-Real-IP')
    if (realIp !== undefined && realIp.length > 0) {
      return realIp.trim()
    }
  }

  // Not behind a trusted proxy — use direct connection IP
  if (remoteIp !== undefined && remoteIp.length > 0) {
    return remoteIp
  }

  return '0.0.0.0'
}

/**
 * Determines whether the original client request arrived over HTTPS.
 *
 * The Node process itself only ever sees plain HTTP when TLS is terminated at
 * a reverse proxy (the documented deployment model), so this only trusts
 * `X-Forwarded-Proto` when the direct connection comes from a configured
 * trusted proxy — otherwise any client could spoof `X-Forwarded-Proto: https`
 * to defeat a `Secure`-cookie check. Absent a trusted proxy, the request is
 * treated as insecure.
 *
 * @param c - Hono request context
 * @param config - Trusted proxy configuration
 * @returns Whether the request should be treated as HTTPS
 */
export function isRequestSecure(c: Context, config: TrustedProxyConfig): boolean {
  const remoteIp = getRemoteIp(c)
  if (!isTrustedRemote(remoteIp, config)) {
    return false
  }

  const forwardedProto = c.req.header('X-Forwarded-Proto')
  if (forwardedProto === undefined) {
    return false
  }

  const firstProto = forwardedProto.split(',')[0]?.trim().toLowerCase()
  return firstProto === 'https'
}

// ─── Middleware ──────────────────────────────────────────────────────────────

/**
 * Creates a Hono middleware that resolves the client IP and sets it on the context.
 * All downstream handlers can access it via `c.get('clientIp')`.
 *
 * @param config - Trusted proxy configuration
 * @returns A Hono middleware function
 */
export function createClientIpMiddleware(
  config: TrustedProxyConfig,
): (c: Context, next: Next) => Promise<void> {
  return async (c: Context, next: Next): Promise<void> => {
    const ip = getClientIp(c, config)
    c.set('clientIp', ip)
    await next()
  }
}
