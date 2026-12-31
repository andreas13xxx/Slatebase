import { describe, it, expect } from 'vitest'
import { checkGitRemoteUrl, redactUrlCredentials } from './remote-url.js'
import { GitCommandFailedError } from './errors.js'

describe('checkGitRemoteUrl', () => {
  it.each([
    'https://github.com/me/notes.git',
    'http://gitea.lan:3000/me/notes.git',
    'https://192.168.1.10/me/notes.git',
    'ssh://git@github.com/me/notes.git',
    'ssh://git@[2001:db8::1]:2222/me/notes.git',
    'git@github.com:me/notes.git',
    'gitea.lan:me/notes.git',
    'git@10.0.0.5:me/notes.git',
  ])('allows the network remote %s', (url) => {
    expect(checkGitRemoteUrl(url)).toBeNull()
  })

  it.each([
    '/app/data/vaults/abcdef123456',
    '../abcdef123456',
    './other',
    'file:///app/data/vaults/abcdef123456',
    'ext::sh -c touch% /tmp/pwned',
    'git://github.com/me/notes.git',
    'fd::17',
  ])('refuses the non-network remote %s', (url) => {
    expect(checkGitRemoteUrl(url)).not.toBeNull()
  })

  it.each([
    'https://localhost/repo.git',
    'https://foo.localhost/repo.git',
    'https://127.0.0.1/repo.git',
    'http://2130706433/repo.git',
    'https://[::1]/repo.git',
    'https://[::ffff:127.0.0.1]/repo.git',
    'http://169.254.169.254/latest/meta-data',
    'https://0.0.0.0/repo.git',
    'ssh://git@127.0.0.1/repo.git',
    'ssh://git@2130706433/repo.git',
    'ssh://git@0x7f.1/repo.git',
    'ssh://git@[fe80::1]/repo.git',
    'git@127.0.0.1:repo.git',
    'git@localhost:repo.git',
    'git@[::1]:repo.git',
  ])('refuses the loopback or link-local remote %s', (url) => {
    expect(checkGitRemoteUrl(url)).not.toBeNull()
  })

  it.each([
    '-uhello',
    'ssh://-oProxyCommand=touch%20x/repo',
    '-oProxyCommand=x:repo',
    ' https://github.com/me/notes.git',
  ])('refuses option-like or padded input %s', (url) => {
    expect(checkGitRemoteUrl(url)).not.toBeNull()
  })

  it('says why a local path is refused', () => {
    expect(checkGitRemoteUrl('/srv/repo')).toMatch(/local paths are not allowed/)
  })
})

describe('credentials inside the URL (audit 9b)', () => {
  it('refuses a user name or token in an https/http URL', () => {
    expect(checkGitRemoteUrl('https://ghp_abc@github.com/me/notes.git')).toMatch(/user name or token/)
    expect(checkGitRemoteUrl('https://me:secret@github.com/me/notes.git')).toMatch(/user name or token/)
    expect(checkGitRemoteUrl('http://me:secret@git.example.invalid/n.git')).toMatch(/user name or token/)
  })

  it('still allows the ssh user part', () => {
    expect(checkGitRemoteUrl('ssh://git@github.com/me/notes.git')).toBeNull()
    expect(checkGitRemoteUrl('git@github.com:me/notes.git')).toBeNull()
  })

  it('redacts only http(s) credentials, up to the last @ before the path', () => {
    expect(redactUrlCredentials('https://me:p@ss@h.invalid/r.git')).toBe('https://***@h.invalid/r.git')
    expect(redactUrlCredentials('ssh://git@h.invalid/r.git')).toBe('ssh://git@h.invalid/r.git')
    expect(redactUrlCredentials('https://h.invalid/me@x/r.git')).toBe('https://h.invalid/me@x/r.git')
  })

  it('redacts credentials in git error messages', () => {
    const error = new GitCommandFailedError(['remote', 'add', 'x', 'https://me:secret@h.invalid/r.git'], "fatal: unable to access 'https://me:secret@h.invalid/r.git/'")
    expect(error.message).not.toContain('secret')
    expect(error.message).toContain('https://***@h.invalid/r.git')
  })
})
