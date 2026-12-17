import { describe, expect, it, vi } from 'vitest'
import { installObsidianGlobals } from './install-globals'
import { createAppInternals } from './app-internals'
import { Events, Tasks, iterateRefs, iterateCacheRefs, parsePropertyId } from './obsidian-api-extensions'
import { DateValue, DurationValue, LinkValue, ListValue, ObjectValue, StringValue, NumberValue, NullValue } from './bases-values'

installObsidianGlobals()
const obs = (): Record<string, unknown> => window.obsidian as unknown as Record<string, unknown>

describe('Events', () => {
  it('offref removes exactly its own listener, even after earlier ones were removed', () => {
    const e = new Events()
    const a = vi.fn(); const b = vi.fn(); const c = vi.fn()
    const refA = e.on('x', a); const refB = e.on('x', b); const refC = e.on('x', c)
    e.offref(refA)
    e.offref(refB)
    e.trigger('x', 1)
    expect(a).not.toHaveBeenCalled()
    expect(b).not.toHaveBeenCalled()
    expect(c).toHaveBeenCalledWith(1)
    e.offref(refC)
    e.trigger('x', 2)
    expect(c).toHaveBeenCalledTimes(1)
  })

  it('tryTrigger calls the listener and does not throw when it does', () => {
    const e = new Events()
    const ref = e.on('x', () => { throw new Error('bad') })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => e.tryTrigger(ref, [1])).not.toThrow()
    const ok = vi.fn()
    e.tryTrigger(e.on('y', ok), ['a'])
    expect(ok).toHaveBeenCalledWith('a')
  })
})

describe('iterateRefs / iterateCacheRefs / parsePropertyId', () => {
  it('stops when the callback returns true', () => {
    const seen: number[] = []
    expect(iterateRefs([1, 2, 3], (n) => { seen.push(n); return n === 2 })).toBe(true)
    expect(seen).toEqual([1, 2])
    expect(iterateRefs([1], () => false)).toBe(false)
  })

  it('walks links before embeds', () => {
    const seen: string[] = []
    const cache = { links: [{ id: 'l' }], embeds: [{ id: 'e' }] }
    iterateCacheRefs(cache, ((r: { id: string }) => { seen.push(r.id) }) as never)
    expect(seen).toEqual(['l', 'e'])
    expect(iterateCacheRefs(null, (() => true) as never)).toBe(false)
  })

  it('splits at the first dot and defaults to a note property', () => {
    expect(parsePropertyId('formula.total')).toEqual({ type: 'formula', name: 'total' })
    expect(parsePropertyId('note.a.b')).toEqual({ type: 'note', name: 'a.b' })
    expect(parsePropertyId('price')).toEqual({ type: 'note', name: 'price' })
  })
})

describe('Tasks', () => {
  it('waits for every task, including ones added while waiting, and survives a rejection', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = new Tasks()
    expect(t.isEmpty()).toBe(true)
    let done = 0
    t.add(async () => { await Promise.resolve(); done++ })
    t.addPromise(Promise.reject(new Error('x')))
    expect(t.isEmpty()).toBe(false)
    await t.promise()
    expect(done).toBe(1)
    expect(t.isEmpty()).toBe(true)
  })
})

describe('window.obsidian additions', () => {
  it('exposes App (instanceof by shape), PopoverState, CapacitorAdapter', () => {
    const App = obs()['App'] as { new (): unknown }
    expect({ vault: {}, workspace: {}, metadataCache: {} } instanceof App).toBe(true)
    expect({ vault: {} } instanceof App).toBe(false)
    expect(() => new App()).toThrow()
    const state = obs()['PopoverState'] as Record<string | number, unknown>
    expect([state['Showing'], state['Shown'], state['Hiding'], state['Hidden']]).toEqual([0, 1, 2, 3])
    expect(state[3]).toBe('Hidden')
    expect(obs()['CapacitorAdapter']).toBeTypeOf('function')
  })

  it('FileSystemAdapter forwards to the open vault adapter', async () => {
    const read = vi.fn(async () => 'hello')
    ;(window as unknown as { app: unknown }).app = { vault: { adapter: { read } } }
    const Adapter = obs()['FileSystemAdapter'] as new () => { read(p: string): Promise<string> }
    await expect(new Adapter().read('a.md')).resolves.toBe('hello')
    expect(read).toHaveBeenCalledWith('a.md')
  })

  it('daily-notes getDateUID keys include the granularity and the period start', () => {
    const di = (window as unknown as { __obsidianDailyNotesInterface: { getDateUID(d: unknown, g?: string): string } }).__obsidianDailyNotesInterface
    const m = (window as unknown as { moment: (s: string) => unknown }).moment
    const day = di.getDateUID(m('2026-12-17T10:30:00'), 'day')
    const month = di.getDateUID(m('2026-12-17T10:30:00'), 'month')
    expect(day.startsWith('day-2026-12-17T00:00:00')).toBe(true)
    expect(month.startsWith('month-2026-12-01T00:00:00')).toBe(true)
  })
})

describe('Bases values (obsidian.d.ts members)', () => {
  it('DateValue', () => {
    expect(new DateValue('2026-12-17T10:30:00').dateOnly().toString()).toBe('2026-12-17')
    expect(DateValue.parseFromString('2026-12-17')?.toString()).toBe('2026-12-17')
    expect(DateValue.parseFromString('not a date')).toBeNull()
    expect(typeof new DateValue('2020-01-01').relative()).toBe('string')
  })

  it('DurationValue', () => {
    const d = DurationValue.parseFromString('2 days')
    expect(d?.getMilliseconds()).toBe(2 * 86_400_000)
    expect(d?.addToDate(new DateValue('2026-12-17')).toString()).toBe('2026-12-19')
    expect(d?.addToDate(new DateValue('2026-12-17'), true).toString()).toBe('2026-12-15')
    expect(DurationValue.parseFromString('nonsense')).toBeNull()
    expect(DurationValue.fromMilliseconds(1500).getMilliseconds()).toBe(1500)
    expect(DurationValue.parseFromString('1M')?.addToDate(new DateValue('2026-01-31')).toString()).toBe('2026-02-28')
  })

  it('ListValue', () => {
    const list = new ListValue([new StringValue('a'), 'b', 3])
    expect(list.length()).toBe(3)
    expect(list.get(1).toString()).toBe('b')
    expect(list.get(2)).toBeInstanceOf(NumberValue)
    expect(list.get(9)).toBe(NullValue.value)
    expect(list.includes(new StringValue('a'))).toBe(true)
    expect(list.includes(new StringValue('z'))).toBe(false)
    expect(list.concat(new ListValue(['c'])).length()).toBe(4)
  })

  it('ObjectValue', () => {
    const o = new ObjectValue({ a: 1, b: null })
    expect(o.isEmpty()).toBe(false)
    expect(new ObjectValue({}).isEmpty()).toBe(true)
    expect(o.get('a')?.toString()).toBe('1')
    expect(o.get('b')).toBe(NullValue.value)
    expect(o.get('missing')).toBeNull()
  })

  it('LinkValue.parseFromString resolves wikilinks and markdown links, rejects other text', () => {
    const app = { metadataCache: { getFirstLinkpathDest: (l: string) => (l === 'Note' ? { path: 'folder/Note.md' } : null) } }
    const wiki = LinkValue.parseFromString(app, '[[Note#Head|Shown]]', 'x.md')
    expect(wiki?.path).toBe('folder/Note.md')
    expect(wiki?.toString()).toBe('Shown')
    expect(LinkValue.parseFromString(app, '[Txt](Other.md)', 'x.md')?.path).toBe('Other.md')
    expect(LinkValue.parseFromString(app, 'plain', 'x.md')).toBeNull()
  })
})

describe('SuggestModal.setInstructions / app.setting / garbleText', () => {
  it('renders one .prompt-instruction row per hint and replaces earlier hints', () => {
    const Modal = obs()['SuggestModal'] as new (app: unknown) => { modalEl: HTMLElement; setInstructions(i: Array<{ command: string; purpose: string }>): void }
    const modal = new Modal({})
    modal.setInstructions([{ command: '↵', purpose: 'open' }, { command: 'esc', purpose: 'close' }])
    modal.setInstructions([{ command: '↑↓', purpose: 'move' }])
    expect(modal.modalEl.querySelectorAll('.prompt-instructions')).toHaveLength(1)
    expect(modal.modalEl.querySelectorAll('.prompt-instruction')).toHaveLength(1)
    expect(modal.modalEl.querySelector('.prompt-instruction-command')?.textContent).toBe('↑↓')
  })

  it('garbleText keeps the shape of the text', () => {
    const app = createAppInternals() as unknown as { garbleText(t: string): string }
    const out = app.garbleText('Hello, World 42!')
    expect(out).not.toBe('Hello, World 42!')
    expect(out).toMatch(/^[A-Z][a-z]{4}, [A-Z][a-z]{4} \d\d!$/)
  })
})

describe('Menu is a Component', () => {
  it('loads when shown, unloads when closed, and releases what was registered on it', async () => {
    const { Menu } = await import('./menu')
    const { Component } = await import('./component')
    const menu = new Menu()
    expect(menu).toBeInstanceOf(Component)
    expect((window.obsidian as unknown as Record<string, unknown>)['Component']).toBe(Component)

    const cleanup = vi.fn()
    const onload = vi.spyOn(menu, 'onload')
    const onunload = vi.spyOn(menu, 'onunload')
    menu.register(cleanup)
    menu.addItem((i) => i.setTitle('x'))
    menu.showAtPosition({ x: 10, y: 10 })
    expect(onload).toHaveBeenCalledTimes(1)
    menu.hide()
    expect(onunload).toHaveBeenCalledTimes(1)
    expect(cleanup).toHaveBeenCalledTimes(1)
    menu.hide()
    expect(onunload).toHaveBeenCalledTimes(1)
  })
})

describe('Events instanceof', () => {
  it('accepts anything with the emitter surface, but subclasses keep the normal check', () => {
    class Mine extends Events {}
    class Other extends Events {}
    expect(new Mine() instanceof Mine).toBe(true)
    expect(new Mine() instanceof Other).toBe(false)
    expect({ on() {}, off() {}, offref() {}, trigger() {} } instanceof Events).toBe(true)
    expect({ on() {} } instanceof Events).toBe(false)
  })
})
