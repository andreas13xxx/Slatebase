import { describe, it, expect, afterEach } from 'vitest'
import { findTextElement, revealSettingText } from './revealSettingText'

function makeRoot(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.appendChild(root)
  Element.prototype.scrollIntoView = () => {}
  return root
}

afterEach(() => { document.body.innerHTML = '' })

describe('revealSettingText', () => {
  it('finds the deepest element showing the text', () => {
    const root = makeRoot('<div><section><label id="x">Zeilennummern anzeigen</label></section></div>')
    expect(findTextElement(root, 'zeilennummern')?.id).toBe('x')
  })

  it('finds text in a placeholder attribute', () => {
    const root = makeRoot('<div><input id="i" placeholder="Ordnername" /></div>')
    expect(findTextElement(root, 'Ordnername')?.id).toBe('i')
  })

  it('highlights the element and clears it on cleanup', () => {
    const root = makeRoot('<p id="p">Hallo Welt</p>')
    const cleanup = revealSettingText(root, 'Hallo Welt')
    expect(root.querySelector('#p')?.classList.contains('settings-search-highlight')).toBe(true)
    cleanup()
    expect(root.querySelector('#p')?.classList.contains('settings-search-highlight')).toBe(false)
  })

  it('finds text in a hidden section body and unfolds the card before scrolling', () => {
    const root = makeRoot(
      '<section class="setting-section"><h3 class="setting-section__title">' +
      '<button class="setting-section__toggle">Selten</button></h3>' +
      '<div class="setting-section__body" hidden><span id="s">Versteckte Option</span></div></section>',
    )
    const body = root.querySelector<HTMLElement>('.setting-section__body')!
    root.querySelector<HTMLElement>('.setting-section__toggle')!.addEventListener('click', () => { body.hidden = false })
    expect(findTextElement(root, 'Versteckte Option')?.id).toBe('s')
    const cleanup = revealSettingText(root, 'Versteckte Option')
    expect(body.hidden).toBe(false)
    cleanup()
  })

  it('does not click the toggle of an already open card', () => {
    const root = makeRoot(
      '<section class="setting-section"><h3 class="setting-section__title">' +
      '<button class="setting-section__toggle">Offen</button></h3>' +
      '<div class="setting-section__body"><span>Sichtbar</span></div></section>',
    )
    let clicks = 0
    root.querySelector('.setting-section__toggle')!.addEventListener('click', () => { clicks += 1 })
    revealSettingText(root, 'Sichtbar')()
    expect(clicks).toBe(0)
  })

  it('waits for text that appears later', async () => {
    const root = makeRoot('<div id="host"></div>')
    const cleanup = revealSettingText(root, 'Spaeter da')
    root.querySelector('#host')!.innerHTML = '<span id="late">Spaeter da</span>'
    await new Promise((r) => setTimeout(r, 0))
    expect(root.querySelector('#late')?.classList.contains('settings-search-highlight')).toBe(true)
    cleanup()
  })

  it('opens the other tabs of a tabbed page to find a text and stays on the tab that has it', async () => {
    const root = makeRoot('<div role="tablist"><button role="tab" id="t1" aria-selected="true">Eins</button><button role="tab" id="t2" aria-selected="false">Zwei</button></div><div id="panel"><p>Erster Inhalt</p></div>')
    const select = (id: string, content: string): void => {
      root.querySelectorAll('[role="tab"]').forEach((tab) => { tab.setAttribute('aria-selected', String(tab.id === id)) })
      root.querySelector('#panel')!.innerHTML = content
    }
    root.querySelector('#t1')!.addEventListener('click', () => { select('t1', '<p>Erster Inhalt</p>') })
    root.querySelector('#t2')!.addEventListener('click', () => { select('t2', '<p id="hit">Nur im zweiten Tab</p>') })

    const cleanup = revealSettingText(root, 'Nur im zweiten Tab')
    await new Promise((r) => setTimeout(r, 600))
    expect(root.querySelector('#hit')?.classList.contains('settings-search-highlight')).toBe(true)
    expect(root.querySelector('#t2')?.getAttribute('aria-selected')).toBe('true')
    cleanup()
  })

  it('goes back to the first tab when no tab has the text', async () => {
    const root = makeRoot('<div role="tablist"><button role="tab" id="t1" aria-selected="true">Eins</button><button role="tab" id="t2" aria-selected="false">Zwei</button></div><div id="panel"></div>')
    const select = (id: string): void => {
      root.querySelectorAll('[role="tab"]').forEach((tab) => { tab.setAttribute('aria-selected', String(tab.id === id)) })
    }
    root.querySelector('#t1')!.addEventListener('click', () => { select('t1') })
    root.querySelector('#t2')!.addEventListener('click', () => { select('t2') })

    const cleanup = revealSettingText(root, 'Gibt es nicht', 700)
    await new Promise((r) => setTimeout(r, 900))
    expect(root.querySelector('#t1')?.getAttribute('aria-selected')).toBe('true')
    cleanup()
  })
})