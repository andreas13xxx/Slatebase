import { describe, it, expect, vi } from 'vitest'
import { renderSettingDefinitions } from './declarative-settings-renderer'
import type { IDeclarativeSettingTab, SettingDefinitionItem } from './declarative-settings-renderer'
import { Setting, StepperComponent } from './setting-tab'

function makeTab(values: Record<string, unknown>, app?: unknown) {
  const setControlValue = vi.fn((key: string, value: unknown) => { values[key] = value })
  const tab = { getControlValue: (k: string) => values[k], setControlValue, update: () => {}, app } as unknown as IDeclarativeSettingTab
  return { tab, setControlValue }
}

function makeVault(folders: string[]) {
  const existing = new Set(folders)
  return {
    getAllFolders: (includeRoot?: boolean) => [...(includeRoot ? [''] : []), ...existing].map((path) => ({ path })),
    getAbstractFileByPath: (path: string) => (existing.has(path) ? { path } : null),
    createFolder: vi.fn(async (path: string) => { existing.add(path); return { path } }),
  }
}

describe('StepperComponent (Obsidian 1.16)', () => {
  it('steps within its limits and reports changes', () => {
    const el = document.createElement('div')
    const onChange = vi.fn()
    let stepper!: StepperComponent
    new Setting(el).addStepper((s) => { stepper = s; s.setLimits(0, 2, 1).setValue(1).onChange(onChange) })
    stepper.incrementEl.click()
    expect(stepper.getValue()).toBe(2)
    expect(stepper.incrementEl.disabled).toBe(true)
    stepper.incrementEl.click()
    expect(onChange).toHaveBeenCalledTimes(1)
    stepper.decrementEl.click()
    stepper.decrementEl.click()
    expect(stepper.getValue()).toBe(0)
    expect(onChange).toHaveBeenLastCalledWith(0)
  })

  it('clamps a typed value and ignores a non-number', () => {
    const el = document.createElement('div')
    let stepper!: StepperComponent
    new Setting(el).addStepper((s) => { stepper = s; s.setLimits(0, 10, 0.5).setValue(1) })
    stepper.inputEl.value = '99'
    stepper.inputEl.dispatchEvent(new Event('change'))
    expect(stepper.getValue()).toBe(10)
    stepper.inputEl.value = ''
    stepper.inputEl.dispatchEvent(new Event('change'))
    expect(stepper.getValue()).toBe(10)
    expect(stepper.inputEl.value).toBe('10')
  })
})

describe('declarative settings: stepper and folder controls (Obsidian 1.16)', () => {
  it('renders the stepper control type and saves its value', () => {
    const el = document.createElement('div')
    const { tab, setControlValue } = makeTab({ count: 3 })
    renderSettingDefinitions([{ name: 'Count', control: { type: 'stepper', key: 'count', min: 0, max: 5 } }] as unknown as SettingDefinitionItem[], el, tab)
    expect((el.querySelector('.stepper-value') as HTMLInputElement).value).toBe('3')
    ;(el.querySelector('.stepper-increment') as HTMLButtonElement).click()
    expect(setControlValue).toHaveBeenCalledWith('count', 4)
  })

  it('suggests the vault folders and creates a missing one', async () => {
    const el = document.createElement('div')
    const vault = makeVault(['Notes', 'Archive'])
    const { tab, setControlValue } = makeTab({ folder: 'New/Sub' }, { vault })
    renderSettingDefinitions([{ name: 'Folder', control: { type: 'folder', key: 'folder' } }] as unknown as SettingDefinitionItem[], el, tab)
    const options = [...el.querySelectorAll('datalist option')].map((o) => (o as HTMLOptionElement).value)
    expect(options).toEqual(['Notes', 'Archive'])
    const create = el.querySelector('button') as HTMLButtonElement
    expect(create.hidden).toBe(false)
    create.click()
    await vi.waitFor(() => expect(vault.createFolder).toHaveBeenCalledWith('New/Sub'))
    await vi.waitFor(() => expect(create.hidden).toBe(true))
    expect(setControlValue).toHaveBeenCalledWith('folder', 'New/Sub')
  })

  it('hides the create offer for an existing folder, and turns it off with a filter', () => {
    const vault = makeVault(['Notes'])
    const el = document.createElement('div')
    renderSettingDefinitions([{ name: 'F', control: { type: 'folder', key: 'f' } }] as unknown as SettingDefinitionItem[], el, makeTab({ f: 'Notes' }, { vault }).tab)
    expect((el.querySelector('button') as HTMLButtonElement).hidden).toBe(true)

    const filtered = document.createElement('div')
    renderSettingDefinitions([{ name: 'F', control: { type: 'folder', key: 'f', filter: () => true } }] as unknown as SettingDefinitionItem[], filtered, makeTab({ f: 'X' }, { vault }).tab)
    expect(filtered.querySelector('button')).toBeNull()

    const forced = document.createElement('div')
    renderSettingDefinitions([{ name: 'F', control: { type: 'folder', key: 'f', filter: () => true, allowCreate: true } }] as unknown as SettingDefinitionItem[], forced, makeTab({ f: 'X' }, { vault }).tab)
    expect(forced.querySelector('button')).not.toBeNull()
  })
})
