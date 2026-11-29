import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  isAllowedRedirectUri,
  isValidCodeChallenge,
  normalizeGrantedScope,
  parseRequestedScope,
  redirectUriMatches,
  verifyPkceS256,
} from './validation.js'

describe('isAllowedRedirectUri', () => {
  it.each([
    'https://claude.ai/api/mcp/auth_callback',
    'https://claude.com/api/mcp/auth_callback',
    'http://localhost/callback',
    'http://localhost:3118/callback',
    'http://127.0.0.1:5000/cb',
    'http://[::1]:5000/cb',
  ])('accepts %s', (uri) => {
    expect(isAllowedRedirectUri(uri)).toBe(true)
  })

  it.each([
    '',
    'http://claude.ai/cb',
    'http://localhost.evil.com/cb',
    'ftp://localhost/cb',
    'myapp://callback',
    'javascript:alert(1)',
    'data:text/html,hi',
    'https://claude.ai/cb#fragment',
    'https://claude.ai/cb#',
    'https://user@claude.ai/cb',
    'https://',
    'relative/path',
    `https://claude.ai/${'a'.repeat(2100)}`,
  ])('rejects %j', (uri) => {
    expect(isAllowedRedirectUri(uri)).toBe(false)
  })
})

describe('redirectUriMatches', () => {
  const registered = ['https://claude.ai/api/mcp/auth_callback', 'http://localhost/callback']

  it('matches exactly', () => {
    expect(redirectUriMatches(registered, 'https://claude.ai/api/mcp/auth_callback')).toBe(true)
  })

  it('rejects near misses (path, query, host, scheme, trailing slash)', () => {
    for (const uri of [
      'https://claude.ai/api/mcp/auth_callback/',
      'https://claude.ai/api/mcp/auth_callback?x=1',
      'https://claude.ai/api/mcp/other',
      'https://claude.ai.evil.com/api/mcp/auth_callback',
      'http://claude.ai/api/mcp/auth_callback',
    ]) {
      expect(redirectUriMatches(registered, uri)).toBe(false)
    }
  })

  it('lets a loopback URI use another port, but nothing else', () => {
    expect(redirectUriMatches(registered, 'http://localhost:51234/callback')).toBe(true)
    expect(redirectUriMatches(registered, 'http://localhost:51234/other')).toBe(false)
    expect(redirectUriMatches(registered, 'http://127.0.0.1:51234/callback')).toBe(false)
  })

  it('does not relax the port for https', () => {
    expect(redirectUriMatches(registered, 'https://claude.ai:8443/api/mcp/auth_callback')).toBe(false)
  })
})

describe('scopes', () => {
  it('parses known scopes, ignores offline_access and unknown values', () => {
    expect(parseRequestedScope('mcp:read mcp:write offline_access')).toEqual(['mcp:read', 'mcp:write'])
    expect(parseRequestedScope('mcp:read bogus')).toEqual(['mcp:read'])
  })

  it('implies read from write and defaults to read-only', () => {
    expect(parseRequestedScope('mcp:write')).toEqual(['mcp:read', 'mcp:write'])
    expect(parseRequestedScope(undefined)).toEqual(['mcp:read'])
    expect(parseRequestedScope('   ')).toEqual(['mcp:read'])
  })

  it('always keeps read in a granted scope', () => {
    expect(normalizeGrantedScope([])).toEqual(['mcp:read'])
    expect(normalizeGrantedScope(['mcp:write', 'junk'])).toEqual(['mcp:read', 'mcp:write'])
  })
})

describe('PKCE', () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
  const challenge = createHash('sha256').update(verifier).digest('base64url')

  it('accepts the matching verifier', () => {
    expect(verifyPkceS256(verifier, challenge)).toBe(true)
  })

  it('rejects a different, too short or badly encoded verifier', () => {
    expect(verifyPkceS256(`${verifier}x`, challenge)).toBe(false)
    expect(verifyPkceS256('short', challenge)).toBe(false)
    expect(verifyPkceS256(`${verifier.slice(0, 40)}!!!`, challenge)).toBe(false)
  })

  it('validates the challenge shape', () => {
    expect(isValidCodeChallenge(challenge)).toBe(true)
    expect(isValidCodeChallenge('short')).toBe(false)
    expect(isValidCodeChallenge(`${challenge}=`)).toBe(false)
  })
})
