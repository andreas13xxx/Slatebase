// Git-Sync remote URL policy
//
// The remote URL is user input, and every user with write access to a vault
// can set one. `git` itself happily fetches from a local path or a `file://`
// URL, so an unchecked URL lets a user pull another vault's repository (or
// any git repo on the server) into a vault they own. Only network transports
// are allowed: `https://`, `http://`, `ssh://` and the scp-like `user@host:path`.
//
// Loopback, link-local and unspecified addresses are refused as literals
// (`localhost`, `127.0.0.1`, `[::1]`, `169.254.169.254`, ...). Private LAN
// ranges stay allowed on purpose: a self-hosted Gitea on the LAN is a normal
// setup. The check works on the literal host only (no DNS lookup); git does its
// own resolution, so a public name that resolves to loopback is not caught here.

/** Why a URL was refused, as a user-facing English sentence. `null` = allowed. */
export type GitRemoteUrlProblem = string | null

const URL_SCHEMES = new Set(['https:', 'http:', 'ssh:'])

/**
 * scp-like syntax: `[user@]host:path`. Git treats a string as scp-like only
 * when no `/` comes before the first `:` and it has no `://`. The host is a
 * plain name or a bracketed IPv6 literal.
 */
const SCP_LIKE = /^(?:[A-Za-z0-9._~-]+@)?(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._-]+):(?!\/\/)(.+)$/

/**
 * Replaces the `user[:password]@` part of every http(s) URL in `text` with `***@`. ssh URLs keep
 * their user (`ssh://git@host` carries no secret and must stay editable). Greedy up to the last
 * `@` before the path, so a raw `@` inside a password is covered too.
 */
export function redactUrlCredentials(text: string): string {
  return text.replace(/\b(https?:\/\/)[^/\s]+@/gi, '$1***@')
}

/**
 * Checks a git-sync remote URL against the transport and host policy.
 * Returns `null` when the URL is allowed, otherwise the reason it is not.
 */
export function checkGitRemoteUrl(url: string): GitRemoteUrlProblem {
  const value = url.trim()
  if (value !== url) return 'remoteUrl must not start or end with whitespace'
  if (value.startsWith('-')) return 'remoteUrl must not start with "-"'
  // `<transport>::<address>` hands the URL to a remote helper (`ext::` runs a command).
  if (/^[A-Za-z][A-Za-z0-9+.-]*::/.test(value)) return 'remoteUrl must not use a "transport::" remote helper'

  if (value.includes('://')) {
    let parsed: URL
    try {
      parsed = new URL(value)
    } catch {
      return 'remoteUrl is not a valid URL'
    }
    if (!URL_SCHEMES.has(parsed.protocol)) {
      return `remoteUrl scheme "${parsed.protocol.replace(/:$/, '')}" is not allowed; use https://, http://, ssh:// or user@host:path`
    }
    // `git remote add` writes the URL, token included, in plain text into <vault>/.git/config.
    // The token belongs in the secret store (the askpass helper hands it to git).
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && (parsed.username !== '' || parsed.password !== '')) {
      return 'remoteUrl must not contain a user name or token. Enter the URL without it and put the token in the credential field'
    }
    return checkHost(parsed.hostname)
  }

  const scp = SCP_LIKE.exec(value)
  if (scp === null) {
    return 'remoteUrl must be a network address (https://, http://, ssh:// or user@host:path); local paths are not allowed'
  }
  return checkHost(scp[1] ?? '')
}

/** Host policy shared by URL and scp-like forms. */
function checkHost(rawHost: string): GitRemoteUrlProblem {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (host.length === 0) return 'remoteUrl has no host'
  if (host.startsWith('-')) return 'remoteUrl host must not start with "-"'
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return 'remoteUrl must not point to this server (localhost)'
  }

  if (host.includes(':')) {
    return isBlockedIpv6(host) ? 'remoteUrl must not point to a loopback or link-local address' : null
  }

  // Numeric-looking hosts: only a canonical dotted quad is accepted. Other
  // forms (`2130706433`, `0x7f.1`, `127.1`) resolve to an IP in ssh/libc but
  // are not normalized by `new URL()` for the non-special `ssh:` scheme.
  if (host.split('.').every((segment) => /^(0x[0-9a-f]*|[0-9]+)$/.test(segment))) {
    const octets = parseDottedQuad(host)
    if (octets === null) return 'remoteUrl host is not a valid IPv4 address'
    return isBlockedIpv4(octets) ? 'remoteUrl must not point to a loopback or link-local address' : null
  }
  return null
}

function parseDottedQuad(host: string): number[] | null {
  const parts = host.split('.')
  if (parts.length !== 4) return null
  const octets: number[] = []
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null
    const n = Number(part)
    if (n > 255) return null
    octets.push(n)
  }
  return octets
}

function isBlockedIpv4(octets: readonly number[]): boolean {
  const [a, b] = octets
  return a === 127 || a === 0 || (a === 169 && b === 254)
}

function isBlockedIpv6(host: string): boolean {
  if (host === '::1' || host === '::' || /^0*(:0*)*:0*1$/.test(host)) return true
  if (/^fe[89ab][0-9a-f]?:/.test(host)) return true
  // IPv4-mapped (`::ffff:127.0.0.1`, also the hex form `new URL()` produces: `::ffff:7f00:1`).
  const mapped = /^::ffff:(.+)$/.exec(host)
  if (mapped !== null) {
    const tail = mapped[1] ?? ''
    const quad = parseDottedQuad(tail)
    if (quad !== null) return isBlockedIpv4(quad)
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail)
    if (hex !== null) {
      const high = parseInt(hex[1] ?? '0', 16)
      return isBlockedIpv4([high >> 8, high & 0xff])
    }
    return true
  }
  return false
}
