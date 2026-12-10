import { describe, it, expect, vi } from 'vitest'
import { createMetadataTypeManager } from './metadata-type-manager'

describe('metadataTypeManager: Plugin.registerPropertyType overlay (Obsidian 1.16)', () => {
  it('assigns a type case-insensitively', () => {
    const m = createMetadataTypeManager()
    m.registerPluginPropertyType('plug-a', 'Due', 'date')
    expect(m.getAssignedWidget('due')).toBe('date')
    expect(m.getAssignedWidget('DUE')).toBe('date')
    expect(m.getPropertyInfo('due')).toEqual({ name: 'Due', type: 'date' })
    expect(m.getTypeInfo('due', 'plain').expected?.type).toBe('date')
  })

  it('accepts the Slatebase name `list` for multitext', () => {
    const m = createMetadataTypeManager()
    m.registerPluginPropertyType('plug-a', 'cast', 'list')
    expect(m.getAssignedWidget('cast')).toBe('multitext')
  })

  it('keeps the first registering plugin\'s type until that plugin unloads', () => {
    const m = createMetadataTypeManager()
    m.registerPluginPropertyType('plug-a', 'rating', 'number')
    m.registerPluginPropertyType('plug-b', 'rating', 'text')
    expect(m.getAssignedWidget('rating')).toBe('number')
    m.unregisterPluginPropertyTypes('plug-a')
    expect(m.getAssignedWidget('rating')).toBe('text')
    m.unregisterPluginPropertyTypes('plug-b')
    expect(m.getAssignedWidget('rating')).toBeNull()
    expect(m.getPropertyInfo('rating')).toBeUndefined()
  })

  it('lets a type the user chose in the vault win over the plugin', () => {
    const m = createMetadataTypeManager()
    m.registerPluginPropertyType('plug-a', 'rating', 'number')
    m.setVaultTypes([{ key: 'rating', type: 'text' }])
    expect(m.getAssignedWidget('rating')).toBe('text')
    m.setVaultTypes([])
    expect(m.getAssignedWidget('rating')).toBe('number')
  })

  it('does not touch the stored properties map (nothing is persisted)', () => {
    const m = createMetadataTypeManager()
    m.registerPluginPropertyType('plug-a', 'rating', 'number')
    expect(Object.keys(m.getAllProperties())).not.toContain('rating')
  })

  it('notifies listeners on register and unregister, not on a no-op unregister', async () => {
    const m = createMetadataTypeManager()
    const listener = vi.fn()
    m.onChange(listener)
    m.registerPluginPropertyType('plug-a', 'x', 'text')
    await Promise.resolve()
    expect(listener).toHaveBeenCalledTimes(1)
    m.unregisterPluginPropertyTypes('nobody')
    await Promise.resolve()
    expect(listener).toHaveBeenCalledTimes(1)
    m.unregisterPluginPropertyTypes('plug-a')
    await Promise.resolve()
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
