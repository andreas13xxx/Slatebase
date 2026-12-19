import { describe, it, expect } from 'vitest'
import { getPluginDir, getPluginFolder, withPluginDir } from './plugin-dir'

describe('plugin-dir', () => {
  it('builds the plugin folder and plugin dir', () => {
    expect(getPluginFolder()).toBe('.obsidian/plugins')
    expect(getPluginDir('hot-reload')).toBe('.obsidian/plugins/hot-reload')
  })

  it('adds dir without mutating, and keeps an existing one', () => {
    const m = { id: 'a', name: 'A', version: '1' }
    expect(withPluginDir(m).dir).toBe('.obsidian/plugins/a')
    expect('dir' in m).toBe(false)
    expect(withPluginDir({ ...m, dir: 'custom/a' }).dir).toBe('custom/a')
  })
})
