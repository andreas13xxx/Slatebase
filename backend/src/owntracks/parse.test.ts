import { describe, expect, it } from 'vitest'
import { cleanDevice, cleanText, parseMessage } from './parse.js'

const NOW = Date.parse('2026-12-13T12:00:00Z')
const OPTIONS = { nowMs: NOW, maxAccuracyM: 100 }
const TST = Math.floor(NOW / 1000) - 60

const location = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  _type: 'location', lat: 50.1, lon: 8.5, tst: TST, acc: 10, tid: 'ab', ...extra,
})

describe('parseMessage', () => {
  it('takes a location', () => {
    const result = parseMessage(location(), 'andreas', OPTIONS)
    expect(result).toEqual({ kind: 'point', point: { tst: TST, lat: 50.1, lon: 8.5, acc: 10, device: 'andreas' } })
  })

  it('falls back to the tracker id for the device name, then to a fixed name', () => {
    expect(parseMessage(location(), undefined, OPTIONS)).toMatchObject({ point: { device: 'ab' } })
    expect(parseMessage(location({ tid: undefined }), undefined, OPTIONS)).toMatchObject({ point: { device: 'gerät' } })
  })

  it('ignores other message types without an error', () => {
    for (const type of ['lwt', 'waypoint', 'card', 'cmd', 'status', 'steps']) {
      expect(parseMessage({ _type: type }, 'x', OPTIONS)).toEqual({ kind: 'ignored' })
    }
  })

  it('rejects bodies that are not an object', () => {
    for (const body of [null, 'x', 3, [1], undefined]) {
      expect(parseMessage(body, 'x', OPTIONS)).toEqual({ kind: 'rejected', reason: 'invalid' })
    }
  })

  it('rejects positions outside the globe or missing', () => {
    expect(parseMessage(location({ lat: 91 }), 'x', OPTIONS)).toEqual({ kind: 'rejected', reason: 'invalid' })
    expect(parseMessage(location({ lon: -181 }), 'x', OPTIONS)).toEqual({ kind: 'rejected', reason: 'invalid' })
    expect(parseMessage(location({ lat: 'a' }), 'x', OPTIONS)).toEqual({ kind: 'rejected', reason: 'invalid' })
    expect(parseMessage(location({ lat: Number.NaN }), 'x', OPTIONS)).toEqual({ kind: 'rejected', reason: 'invalid' })
  })

  it('rejects a missing, ancient or future time', () => {
    expect(parseMessage(location({ tst: undefined }), 'x', OPTIONS)).toEqual({ kind: 'rejected', reason: 'invalid' })
    expect(parseMessage(location({ tst: 0 }), 'x', OPTIONS)).toEqual({ kind: 'rejected', reason: 'invalid' })
    expect(parseMessage(location({ tst: TST + 3 * 86_400 }), 'x', OPTIONS)).toEqual({ kind: 'rejected', reason: 'future' })
    expect(parseMessage(location({ tst: TST + 3600 }), 'x', OPTIONS)).toMatchObject({ kind: 'point' })
  })

  it('rejects a position that is too inaccurate, keeps one without accuracy', () => {
    expect(parseMessage(location({ acc: 101 }), 'x', OPTIONS)).toEqual({ kind: 'rejected', reason: 'accuracy' })
    expect(parseMessage(location({ acc: 100 }), 'x', OPTIONS)).toMatchObject({ kind: 'point' })
    const noAcc = parseMessage(location({ acc: undefined }), 'x', OPTIONS)
    expect(noAcc).toMatchObject({ kind: 'point' })
    expect(noAcc.kind === 'point' && 'acc' in noAcc.point).toBe(false)
  })

  it('keeps region names, cleaned and capped', () => {
    const result = parseMessage(location({ inregions: ['Zuhause', 'a|b', 5, '', 'c', 'd', 'e', 'f'] }), 'x', OPTIONS)
    expect(result.kind === 'point' && result.point.regions).toEqual(['Zuhause', 'a/b', 'c', 'd', 'e'])
  })

  it('takes the name of an entered region from a transition', () => {
    const body = { _type: 'transition', event: 'enter', desc: 'Büro', lat: 50, lon: 8, tst: TST }
    expect(parseMessage(body, 'x', OPTIONS)).toMatchObject({ kind: 'point', point: { regions: ['Büro'] } })
    expect(parseMessage({ ...body, event: 'leave' }, 'x', OPTIONS)).toMatchObject({ kind: 'point', point: { lat: 50 } })
    expect(parseMessage({ ...body, event: 'leave' }, 'x', OPTIONS)).not.toHaveProperty('point.regions')
  })

  it('ignores a transition without a position', () => {
    expect(parseMessage({ _type: 'transition', event: 'enter', desc: 'x', tst: TST }, 'x', OPTIONS)).toEqual({ kind: 'ignored' })
  })
})

describe('cleanText', () => {
  it('removes what would break a table or a comment', () => {
    expect(cleanText('a|b\nc <!-- x --> `d` [e]')).toBe('a/b c x d e')
  })
  it('cuts to the limit', () => {
    expect(cleanText('x'.repeat(200))).toHaveLength(160)
  })
  it('cleanDevice never returns an empty name', () => {
    expect(cleanDevice('', '  ')).toBe('gerät')
    expect(cleanDevice('  Pixel 8 ')).toBe('Pixel 8')
  })
})
