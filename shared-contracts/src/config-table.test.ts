import { describe, expect, it } from 'vitest'
import { APP_CONFIG_DEFAULTS, mergeAppConfig } from './app-config.js'

describe('mergeConfig defaults', () => {
  it('hands out a copy of an object default, so changing it does not change the default of every vault', () => {
    const first = mergeAppConfig({})
    ;(first['pdfExportSettings'] as { pageSize: string }).pageSize = 'changed'
    const second = mergeAppConfig({})
    expect((second['pdfExportSettings'] as { pageSize: string }).pageSize).toBe('Letter')
    expect((APP_CONFIG_DEFAULTS['pdfExportSettings'] as { pageSize: string }).pageSize).toBe('Letter')
  })

  it('hands out a list default the caller may change', () => {
    const list = mergeAppConfig({})['mobileToolbarCommands'] as string[]
    list.push('x')
    expect((mergeAppConfig({})['mobileToolbarCommands'] as string[]).includes('x')).toBe(false)
  })
})
