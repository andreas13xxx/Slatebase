import { describe, expect, it } from 'vitest'
import ts from 'typescript'
import fs from 'node:fs'
import path from 'node:path'
import { installObsidianGlobals } from './install-globals'

installObsidianGlobals()

/**
 * Compares the class inheritance tree of `obsidian.d.ts` with `window.obsidian`: for every
 * `class A extends B`, `A.prototype instanceof B` must hold. Plugins rely on this through
 * `instanceof` checks and by calling inherited methods.
 */
const KNOWN_GAPS: Record<string, string> = {}

function readHierarchy(): Array<{ name: string; parent: string }> {
  const file = path.resolve(process.cwd(), 'node_modules/obsidian/obsidian.d.ts')
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const out: Array<{ name: string; parent: string }> = []
  for (const st of src.statements) {
    if (!ts.isClassDeclaration(st) || !st.name) continue
    const isExported = ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    if (!isExported) continue
    const ext = st.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]
    if (!ext) continue
    // `Foo<T>` -> `Foo`
    const parent = ts.isIdentifier(ext.expression) ? ext.expression.text : undefined
    if (parent) out.push({ name: st.name.text, parent })
  }
  return out
}

describe('class inheritance matches obsidian.d.ts', () => {
  const obs = window.obsidian as unknown as Record<string, { prototype: object } | undefined>
  const pairs = readHierarchy()

  it('reads a plausible number of relations', () => {
    expect(pairs.length).toBeGreaterThan(60)
  })

  it('every `class A extends B` holds at runtime (except the listed gaps)', () => {
    const wrong: string[] = []
    for (const { name, parent } of pairs) {
      const child = obs[name]
      const base = obs[parent]
      if (!child || !base) continue // a missing class is covered by obsidian-d-ts-surface.test.ts
      if (!(child.prototype instanceof (base as unknown as new () => object))) wrong.push(`${name} extends ${parent}`)
    }
    const unexpected = wrong.filter((w) => !(w in KNOWN_GAPS))
    const stale = Object.keys(KNOWN_GAPS).filter((k) => !wrong.includes(k))
    expect({ unexpected, stale }).toEqual({ unexpected: [], stale: [] })
  })
})
