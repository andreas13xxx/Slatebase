import { describe, expect, it } from 'vitest'
import type { IApiClient } from '../api'
import {
  CUSTOM_CREATURE_MAX_CHARS,
  customCreaturePath,
  forgetCustomCreature,
  loadCustomCreature,
  parseCustomCreature,
  sanitizeCreatureSvg,
  svgToDataUrl,
} from './customCreature'

const GOOD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="20" fill="#c33"/></svg>'

describe('sanitizeCreatureSvg', () => {
  it('accepts a plain drawing, also with a prolog and comments', () => {
    expect(sanitizeCreatureSvg(GOOD)).toBe(GOOD)
    expect(sanitizeCreatureSvg(`<?xml version="1.0"?>\n<!-- fox -->\n${GOOD}\n`)).not.toBeNull()
  })

  it('accepts links that stay inside the drawing', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><defs><g id="a"><circle r="3"/></g></defs><use href="#a"/><rect fill="url(#g)"/></svg>'
    expect(sanitizeCreatureSvg(svg)).not.toBeNull()
  })

  it.each([
    ['script element', '<svg><script>alert(1)</script></svg>'],
    ['script in other case', '<svg><SCRIPT>alert(1)</SCRIPT></svg>'],
    ['event handler', '<svg onload="alert(1)"><rect/></svg>'],
    ['event handler on a child', '<svg><rect onclick = "x()"/></svg>'],
    ['foreignObject', '<svg><foreignObject><div/></foreignObject></svg>'],
    ['javascript URL', '<svg><a href="javascript:alert(1)"><rect/></a></svg>'],
    ['external image link', '<svg><use href="https://example.com/x.svg#a"/></svg>'],
    ['external xlink', '<svg><use xlink:href="http://example.com/a"/></svg>'],
    ['external url()', '<svg><rect fill="url(https://example.com/a)"/></svg>'],
    ['entity declaration', '<!DOCTYPE svg [<!ENTITY x "y">]><svg><rect/></svg>'],
    ['@import', '<svg><style>@import url(x.css);</style></svg>'],
    ['animate', '<svg><animate attributeName="href" values="javascript:alert(1)"/></svg>'],
    ['not an SVG', '<html><body>hi</body></html>'],
    ['text before the SVG', 'hello <svg></svg>'],
    ['text after the SVG', '<svg></svg> trailing'],
    ['empty', ''],
  ])('rejects %s', (_name, svg) => {
    expect(sanitizeCreatureSvg(svg)).toBeNull()
  })

  it('rejects a drawing over the size limit', () => {
    const big = `<svg>${'<rect/>'.repeat(CUSTOM_CREATURE_MAX_CHARS)}</svg>`
    expect(sanitizeCreatureSvg(big)).toBeNull()
  })
})

describe('ids and paths', () => {
  it('parses custom creature values only', () => {
    expect(parseCustomCreature('custom-my-fox')).toBe('my-fox')
    expect(parseCustomCreature('cat')).toBeNull()
    expect(parseCustomCreature('custom-')).toBeNull()
    expect(parseCustomCreature('custom-../x')).toBeNull()
  })

  it('builds the vault path', () => {
    expect(customCreaturePath('fox')).toBe('.obsidian/companion/fox/creature.svg')
  })

  it('encodes the drawing as a data URL', () => {
    expect(svgToDataUrl(GOOD).startsWith('data:image/svg+xml;charset=utf-8,%3Csvg')).toBe(true)
  })
})

describe('loadCustomCreature', () => {
  function client(content: string | Error): { api: IApiClient; calls: string[] } {
    const calls: string[] = []
    const api = {
      fetchFileContent: (_v: string, path: string) => {
        calls.push(path)
        return content instanceof Error ? Promise.reject(content) : Promise.resolve({ content })
      },
    } as unknown as IApiClient
    return { api, calls }
  }

  it('returns a data URL, and reads the file once', async () => {
    const { api, calls } = client(GOOD)
    forgetCustomCreature('v1', 'a')
    const first = await loadCustomCreature(api, 'v1', 'a')
    await loadCustomCreature(api, 'v1', 'a')
    expect(first?.startsWith('data:image/svg+xml')).toBe(true)
    expect(calls).toEqual(['.obsidian/companion/a/creature.svg'])
  })

  it('gives null for a rejected drawing, a missing file and an invalid id', async () => {
    forgetCustomCreature('v1', 'bad')
    forgetCustomCreature('v1', 'gone')
    expect(await loadCustomCreature(client('<svg><script/></svg>').api, 'v1', 'bad')).toBeNull()
    expect(await loadCustomCreature(client(new Error('404')).api, 'v1', 'gone')).toBeNull()
    expect(await loadCustomCreature(client(GOOD).api, 'v1', '../x')).toBeNull()
  })
})
