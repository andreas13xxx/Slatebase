import { afterEach, describe, expect, it } from 'vitest'
import { browserFamily, createNoiseEnv } from './env'
import { noteRealtimeStatus, resetServerState } from './serverState'

describe('browserFamily', () => {
  it.each([
    ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox 140'],
    ['Mozilla/5.0 AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0', 'Edge 126'],
    ['Mozilla/5.0 AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36', 'Chrome 126'],
    ['Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15', 'Safari 17'],
    ['curl/8', 'Other'],
  ])('%s', (ua, expected) => {
    expect(browserFamily(ua)).toBe(expected)
  })
})

describe('server state', () => {
  afterEach(() => resetServerState())

  it('is "restarting" only after a connection was up and then went down', () => {
    const env = createNoiseEnv()
    expect(env.serverRestarting()).toBe(false)
    noteRealtimeStatus('connecting')
    expect(env.serverRestarting()).toBe(false)
    noteRealtimeStatus('connected')
    expect(env.serverRestarting()).toBe(false)
    noteRealtimeStatus('disconnected')
    expect(env.serverRestarting()).toBe(true)
    noteRealtimeStatus('connected')
    expect(env.serverRestarting()).toBe(false)
  })
})
