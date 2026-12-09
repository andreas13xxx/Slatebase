import { afterEach, describe, expect, it } from 'vitest'
import {
  extractLeadClasses,
  registerPluginPortalClasses,
  resetBodyPortalTagger,
  resolvePortalOwner,
  unregisterPluginPortalClasses,
} from './body-portal-tagger'
import { CssInjector } from './css-injector'

/** Let MutationObserver callbacks run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  resetBodyPortalTagger()
  document.body.innerHTML = ''
  document.head.querySelectorAll('style').forEach((s) => s.remove())
})

describe('extractLeadClasses', () => {
  it('takes the classes of the first compound of each selector', () => {
    const leads = extractLeadClasses('.excalidraw .dropdown-menu{a:b} .foo.bar > .baz{c:d} .x, .y .z{e:f}')
    expect([...leads].sort()).toEqual(['bar', 'excalidraw', 'foo', 'x', 'y'])
  })

  it('skips host compounds on html/body', () => {
    const leads = extractLeadClasses('body.theme-dark .panel{a:b} .theme-dark .card{c:d} html .menu{e:f}')
    expect([...leads].sort()).toEqual(['card', 'menu', 'panel'])
  })

  it('looks inside at-rules but ignores keyframes, :not() and strings', () => {
    const leads = extractLeadClasses(
      '@media (min-width: 1px){.inside{a:b}} @keyframes spin{from{x:y}to{x:z}} .a:not(.b){c:d} .q{content:".fake{"}',
    )
    expect([...leads].sort()).toEqual(['a', 'inside', 'q'])
  })
})

describe('resolvePortalOwner', () => {
  it('returns the single plugin whose lead classes match', () => {
    registerPluginPortalClasses('ex', '.excalidraw .menu{a:b}')
    const el = document.createElement('div')
    el.className = 'excalidraw excalidraw-container'
    expect(resolvePortalOwner(el)).toBe('ex')
  })

  it('returns null when two plugins claim the class', () => {
    registerPluginPortalClasses('a', '.shared{a:b}')
    registerPluginPortalClasses('b', '.shared .x{a:b}')
    const el = document.createElement('div')
    el.className = 'shared'
    expect(resolvePortalOwner(el)).toBeNull()
  })

  it('ignores classes defined by Slatebase stylesheets', () => {
    const own = document.createElement('style')
    own.setAttribute('data-vite-dev-id', '/src/App.css')
    own.textContent = '.sb-context-menu{color:red}'
    document.head.appendChild(own)
    registerPluginPortalClasses('ex', '.sb-context-menu{a:b}')
    const el = document.createElement('div')
    el.className = 'sb-context-menu'
    expect(resolvePortalOwner(el)).toBeNull()
  })
})

describe('body observer', () => {
  it('tags a portal whose classes are set after it was appended', async () => {
    registerPluginPortalClasses('ex', '.excalidraw .dropdown-menu{a:b}')
    const portal = document.createElement('div')
    document.body.appendChild(portal)
    await flush()
    expect(portal.hasAttribute('data-plugin-id')).toBe(false)

    portal.className = 'excalidraw excalidraw-container'
    await flush()
    expect(portal.getAttribute('data-plugin-id')).toBe('ex')

    // A framework resetting className later keeps the attribute.
    portal.className = ''
    portal.classList.add('excalidraw', 'theme--dark')
    await flush()
    expect(portal.getAttribute('data-plugin-id')).toBe('ex')
  })

  it('tags body children that already existed when the CSS was registered', () => {
    const portal = document.createElement('div')
    portal.className = 'excalidraw'
    document.body.appendChild(portal)
    registerPluginPortalClasses('ex', '.excalidraw{a:b}')
    expect(portal.getAttribute('data-plugin-id')).toBe('ex')
  })

  it('never retags an element that already carries a plugin id', () => {
    registerPluginPortalClasses('ex', '.excalidraw{a:b}')
    const el = document.createElement('div')
    el.setAttribute('data-plugin-id', 'other')
    el.className = 'excalidraw'
    document.body.appendChild(el)
    expect(el.getAttribute('data-plugin-id')).toBe('other')
  })

  it('stops tagging once the plugin is unregistered', async () => {
    registerPluginPortalClasses('ex', '.excalidraw{a:b}')
    unregisterPluginPortalClasses('ex')
    const el = document.createElement('div')
    el.className = 'excalidraw'
    document.body.appendChild(el)
    await flush()
    expect(el.hasAttribute('data-plugin-id')).toBe(false)
  })

  it('is wired into CssInjector inject/remove', async () => {
    const injector = new CssInjector()
    injector.inject('ex', '.excalidraw .dropdown-menu{color:red}')
    const el = document.createElement('div')
    el.className = 'excalidraw'
    document.body.appendChild(el)
    await flush()
    expect(el.getAttribute('data-plugin-id')).toBe('ex')

    injector.remove('ex')
    const later = document.createElement('div')
    later.className = 'excalidraw'
    document.body.appendChild(later)
    await flush()
    expect(later.hasAttribute('data-plugin-id')).toBe(false)
  })
})
