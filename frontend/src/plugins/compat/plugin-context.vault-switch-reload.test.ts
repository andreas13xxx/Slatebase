import { describe, it, expect } from 'vitest'
import { shouldReloadForVaultSwitch } from './plugin-context'

// Smart Connections locks window.smart_env for the life of the page; a second start after a vault switch threw
// "Cannot read properties of undefined (reading 'app')". Obsidian opens each vault in its own window.
describe('shouldReloadForVaultSwitch', () => {
  it('reloads when a plugin that cannot start twice was running', () => {
    expect(shouldReloadForVaultSwitch(['dataview', 'smart-connections'], 0, 100_000)).toBe(true)
  })

  it('does not reload for ordinary plugins', () => {
    expect(shouldReloadForVaultSwitch(['dataview'], 0, 100_000)).toBe(false)
    expect(shouldReloadForVaultSwitch([], 0, 100_000)).toBe(false)
  })

  it('refuses a second reload right after the last one', () => {
    expect(shouldReloadForVaultSwitch(['smart-connections'], 98_000, 100_000)).toBe(false)
  })
})
