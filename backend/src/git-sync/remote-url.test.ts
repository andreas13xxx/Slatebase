import { describe, it, expect } from 'vitest'
import { checkGitRemoteUrl } from './remote-url.js'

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
