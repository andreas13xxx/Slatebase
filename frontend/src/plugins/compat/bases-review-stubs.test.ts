/**
 * Tests for the Bases stubs filled in after the 2026-12 review: config formulas, `config.set()`
 * persistence, `update()` instead of a remount, the `bases` toggle and Value semantics.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { installObsidianGlobals } from './install-globals'
import { BasesQueryController, type DrivableBasesView } from './bases-query-controller'
import { registerBasesView, setBasesFeatureEnabled, resetForVault } from './bases-view-registry'
import { ListValue, DateValue, NumberValue, StringValue, Value } from './bases-values'
import type { IApiClient } from '../../api'
import type { BaseDocument, BaseView, BaseQueryResultWire } from '@slatebase/shared-contracts'

installObsidianGlobals()

function makeApiClient(result: BaseQueryResultWire): IApiClient {
  return {
    queryBase: vi.fn().mockResolvedValue(result),
    getPropertyTypes: vi.fn().mockResolvedValue({ entries: [] }),
  } as unknown as IApiClient
}

const view: BaseView = { type: 'cards', name: 'V', order: ['title'] }
const doc: BaseDocument = { views: [view] }
const result: BaseQueryResultWire = { rows: [{ path: 'a.md', fileName: 'a', values: { title: ['Alpha'] } }], total: 1 }

type Config = { get(k: string): unknown; setViewData(k: string, v: unknown): void; set(k: string, v: unknown): void; getEvaluatedFormula(v: unknown, k: string): unknown; _onSet?: (k: string, v: unknown) => void }
const newConfig = (): Config => new (window.obsidian!['BasesViewConfig'] as unknown as new () => Config)()

afterEach(() => {
  setBasesFeatureEnabled(true)
  resetForVault()
})

describe('BasesViewConfig', () => {
  it('getEvaluatedFormula evaluates the option through the controller', async () => {
    const config = newConfig()
    config.setViewData('label', '"x" + 1')
    const target: DrivableBasesView = { config, onDataUpdated: vi.fn() }
    const ctrl = new BasesQueryController({ apiClient: makeApiClient(result), vaultId: 'v', doc, view, target })
    await ctrl.start()
    const value = config.getEvaluatedFormula(null, 'label') as Value
    expect(value.toString()).toBe('x1')
    ctrl.stop()
  })

  it('set() hands a changed value to the host and skips an unchanged one', () => {
    const config = newConfig()
    const onSet = vi.fn()
    config._onSet = onSet
    config.set('zoom', 3)
    config.set('zoom', 3)
    config.set('zoom', 4)
    expect(onSet.mock.calls).toEqual([['zoom', 3], ['zoom', 4]])
    expect(config.get('zoom')).toBe(4)
  })
})

describe('BasesQueryController.update', () => {
  it('re-runs the query with the new view instead of needing a new controller', async () => {
    const api = makeApiClient(result)
    const target: DrivableBasesView = { onDataUpdated: vi.fn() }
    const ctrl = new BasesQueryController({ apiClient: api, vaultId: 'v', doc, view, target })
    await ctrl.start()
    const next: BaseView = { ...view, order: ['title', 'status'] }
    ctrl.update({ views: [next] }, next)
    await vi.waitFor(() => expect(target.allProperties).toEqual(['title', 'status']))
    expect(api.queryBase).toHaveBeenCalledTimes(2)
    ctrl.stop()
  })
})

describe('registerBasesView and the bases toggle', () => {
  it('refuses while Bases is switched off', () => {
    setBasesFeatureEnabled(false)
    expect(registerBasesView('x-view', { name: 'X', icon: 'x', factory: () => ({}) } as never, 'p')).toBe(false)
    setBasesFeatureEnabled(true)
    expect(registerBasesView('x-view', { name: 'X', icon: 'x', factory: () => ({}) } as never, 'p')).toBe(true)
  })
})

describe('Value semantics', () => {
  it('each class names its own type', () => {
    expect((NumberValue as unknown as { type: string }).type).toBe('number')
    expect((StringValue as unknown as { type: string }).type).toBe('string')
    expect((ListValue as unknown as { type: string }).type).toBe('list')
  })
  it('lists compare element-wise, dates by time', () => {
    expect(new ListValue([new NumberValue(1), new StringValue('a')]).equals(new ListValue([new NumberValue(1), new StringValue('a')]))).toBe(true)
    expect(new ListValue([new NumberValue(1)]).equals(new ListValue([new NumberValue(2)]))).toBe(false)
    expect(new DateValue('2024-01-01T00:00:00Z').equals(new DateValue('2024-01-01T00:00:00.000Z'))).toBe(true)
  })
})
