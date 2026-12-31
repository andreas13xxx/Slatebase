import { describe, it, expect } from 'vitest'
import { parseQueryExpression, needsContent, isEmptyQuery, type QueryNode } from './query-expression.js'
import { evaluateContent, evaluateMeta, type FileFacts } from './query-evaluator.js'
import { RegexValidationError, SearchQueryValidationError } from './errors.js'

const t = (value: string, phrase = false): QueryNode => ({ kind: 'text', value, phrase })

describe('parseQueryExpression', () => {
  it('reads separate words as AND', () => {
    expect(parseQueryExpression('meeting work')).toEqual({ kind: 'and', children: [t('meeting'), t('work')] })
  })

  it('reads a quoted phrase as one term', () => {
    expect(parseQueryExpression('"star wars"')).toEqual(t('star wars', true))
  })

  it('binds OR weaker than AND', () => {
    expect(parseQueryExpression('a b OR c')).toEqual({
      kind: 'or',
      children: [{ kind: 'and', children: [t('a'), t('b')] }, t('c')],
    })
  })

  it('groups with parentheses, also without spaces', () => {
    expect(parseQueryExpression('meeting (work OR meetup)')).toEqual({
      kind: 'and',
      children: [t('meeting'), { kind: 'or', children: [t('work'), t('meetup')] }],
    })
    expect(parseQueryExpression('(a OR b)c')).toEqual({ kind: 'and', children: [{ kind: 'or', children: [t('a'), t('b')] }, t('c')] })
  })

  it('negates a term and a group', () => {
    expect(parseQueryExpression('-a -(b OR c)')).toEqual({
      kind: 'and',
      children: [{ kind: 'not', child: t('a') }, { kind: 'not', child: { kind: 'or', children: [t('b'), t('c')] } }],
    })
  })

  it('keeps a lone minus and lowercase "or" as words', () => {
    expect(parseQueryExpression('a - b or c')).toEqual({ kind: 'and', children: [t('a'), t('-'), t('b'), t('or'), t('c')] })
  })

  it('parses /regex/ and validates it', () => {
    expect(parseQueryExpression('/\\d{4}-\\d{2}/')).toEqual({ kind: 'regex', source: '\\d{4}-\\d{2}', flags: '' })
    // The server's linear-time engine has no lookahead: such a pattern is refused with a reason.
    expect(() => parseQueryExpression('/a(?=b)/')).toThrow(RegexValidationError)
    // A nested quantifier is fine: it cannot backtrack on that engine.
    expect(() => parseQueryExpression('/(ab+)+/')).not.toThrow()
  })

  it('treats a path-like word without closing slash as text', () => {
    expect(parseQueryExpression('/usr')).toEqual(t('/usr'))
  })

  it('parses [key], [key:value] and leaves links alone', () => {
    expect(parseQueryExpression('[status]')).toEqual({ kind: 'file', op: 'property', value: 'status', propertyKey: 'status' })
    expect(parseQueryExpression('[status:"in progress"]')).toEqual({
      kind: 'file', op: 'property', value: 'status=in progress', propertyKey: 'status', propertyValue: 'in progress',
    })
    expect(parseQueryExpression('[[Wiki]]')).toEqual(t('[[Wiki]]'))
    expect(parseQueryExpression('[text](url)')).toEqual(t('[text](url)'))
  })

  it('parses tag: with or without #', () => {
    expect(parseQueryExpression('tag:#work')).toEqual({ kind: 'file', op: 'tag', value: 'work' })
  })

  it('gives scope operators a sub-query', () => {
    expect(parseQueryExpression('line:(mix (flour OR sugar))')).toEqual({
      kind: 'scope', op: 'line', child: { kind: 'and', children: [t('mix'), { kind: 'or', children: [t('flour'), t('sugar')] }] },
    })
  })

  it('gives path:/file: a sub-query or a regex', () => {
    expect(parseQueryExpression('file:(daily OR weekly)')).toEqual({
      kind: 'field', op: 'file', child: { kind: 'or', children: [t('daily'), t('weekly')] },
    })
    expect(parseQueryExpression('path:/^Projects/')).toMatchObject({ kind: 'file', op: 'path', regex: { source: '^Projects' } })
  })

  it('keeps unknown foo:bar as text', () => {
    expect(parseQueryExpression('inline:x')).toEqual(t('inline:x'))
  })

  it('never fails on unbalanced parentheses', () => {
    expect(parseQueryExpression('(a OR b')).toEqual({ kind: 'or', children: [t('a'), t('b')] })
    expect(parseQueryExpression('a ) b')).toEqual({ kind: 'and', children: [t('a'), t('b')] })
    expect(isEmptyQuery(parseQueryExpression('()'))).toBe(true)
  })

  it('rejects absurdly deep nesting', () => {
    expect(() => parseQueryExpression('('.repeat(100) + 'a')).toThrow(SearchQueryValidationError)
  })

  it('knows when the text is needed', () => {
    expect(needsContent(parseQueryExpression('tag:x [a]'))).toBe(false)
    expect(needsContent(parseQueryExpression('tag:x word'))).toBe(true)
  })
})

describe('evaluateContent', () => {
  const facts = (tags: string[] = []): FileFacts => ({
    path: 'Projects/Plan.md',
    name: 'Plan.md',
    matchesFileNode: (n) => (n.op === 'tag' ? tags.includes(n.value) : true),
  })
  const doc = ['# Plan', 'meeting with the team', 'work starts monday', '', 'meetup later'].join('\n').split('\n')
  const run = (q: string, cs = false, f = facts()) => {
    const r = evaluateContent(parseQueryExpression(q), f, doc, cs)
    return r.ok ? [...r.hits.keys()].sort((a, b) => a - b) : null
  }

  it('matches words anywhere in the file, not as a phrase', () => {
    expect(run('meeting monday')).toEqual([1, 2])
    expect(run('"meeting monday"')).toBeNull()
  })

  it('OR keeps the hits of every side that matched', () => {
    expect(run('meetup OR absent')).toEqual([4])
    expect(run('meeting (work OR absent)')).toEqual([1, 2])
  })

  it('a negation removes the file but adds no hits', () => {
    expect(run('meeting -absent')).toEqual([1])
    expect(run('meeting -monday')).toBeNull()
    expect(run('-absent')).toEqual([])
  })

  it('reports every match range in a line', () => {
    const r = evaluateContent(parseQueryExpression('e t'), facts(), ['meet'], false)
    expect(r.hits.get(0)).toEqual([{ start: 1, end: 2 }, { start: 2, end: 3 }, { start: 3, end: 4 }])
  })

  it('matches /regex/ per line', () => {
    expect(run('/^work/')).toEqual([2])
    expect(run('/^WORK/', true)).toBeNull()
  })

  it('evaluates sub-queries inside one line', () => {
    expect(run('line:(meeting team)')).toEqual([1])
    expect(run('line:(meeting monday)')).toBeNull()
    expect(run('line:(meetup OR monday)')).toEqual([2, 4])
  })

  it('combines metadata and text terms', () => {
    expect(run('tag:plan meeting', false, facts(['plan']))).toEqual([1])
    expect(run('tag:plan meeting', false, facts([]))).toBeNull()
    expect(run('tag:plan OR meeting', false, facts([]))).toEqual([1])
  })
})

describe('evaluateMeta', () => {
  const f: FileFacts = { path: 'Daily/2026-12-10.md', name: '2026-12-10.md', matchesFileNode: (n) => n.op === 'tag' && n.value === 'daily' }

  it('decides on metadata alone, unknown when text is involved', () => {
    expect(evaluateMeta(parseQueryExpression('tag:daily'), f)).toBe(true)
    expect(evaluateMeta(parseQueryExpression('tag:other'), f)).toBe(false)
    expect(evaluateMeta(parseQueryExpression('tag:other word'), f)).toBe(false)
    expect(evaluateMeta(parseQueryExpression('tag:daily word'), f)).toBeNull()
    expect(evaluateMeta(parseQueryExpression('tag:other OR word'), f)).toBeNull()
  })

  it('matches path:/file: sub-queries against the field', () => {
    expect(evaluateMeta(parseQueryExpression('file:(2026 OR 2025)'), f)).toBe(true)
    expect(evaluateMeta(parseQueryExpression('path:(weekly OR -daily)'), f)).toBe(false)
  })
})
