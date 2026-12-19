import { describe, it, expect } from 'vitest'
import { buildCm5ModeInfo } from './cm5-mode-info'

describe('buildCm5ModeInfo', () => {
  it('lists the editor languages in CM5 modeInfo shape', () => {
    const info = buildCm5ModeInfo()
    const js = info.find((m) => m.name === 'JavaScript')
    expect(js).toMatchObject({ mode: 'javascript', mime: 'text/x-javascript' })
    expect(js?.ext).toContain('js')
  })

  it('returns a fresh mutable array on each call (plugins push and splice)', () => {
    const a = buildCm5ModeInfo()
    a.push({ name: 'ZZZ', mime: 'text/x-zzz', mode: 'zzz-test' })
    expect(buildCm5ModeInfo().some((m) => m.mode === 'zzz-test')).toBe(false)
  })
})
