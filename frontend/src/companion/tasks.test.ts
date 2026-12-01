import { describe, expect, it } from 'vitest'
import { findOpenTasks } from './tasks'

describe('findOpenTasks', () => {
  it('counts open tasks and reports the first one with its heading', () => {
    const note = '# Today\n\n## Work\n- [x] done\n- [ ] one\n- [ ] two\n\n## Home\n- [ ] three\n'
    expect(findOpenTasks(note)).toEqual({ count: 3, firstLine: 4, heading: 'Work' })
  })

  it('returns null without open tasks', () => {
    expect(findOpenTasks('- [x] done\nplain text\n')).toBeNull()
  })

  it('skips frontmatter and fenced code', () => {
    const note = '---\ntitle: - [ ] not a task\n---\n```\n- [ ] in code\n```\n- [ ] real\n'
    expect(findOpenTasks(note)).toEqual({ count: 1, firstLine: 6, heading: null })
  })

  it('accepts other bullets, numbered lists and CRLF', () => {
    expect(findOpenTasks('* [ ] a\r\n1. [ ] b\r\n+ [ ] c\r\n')?.count).toBe(3)
  })

  it('does not count an empty "[ ]" without text', () => {
    expect(findOpenTasks('- [ ]\n')).toBeNull()
  })
})
