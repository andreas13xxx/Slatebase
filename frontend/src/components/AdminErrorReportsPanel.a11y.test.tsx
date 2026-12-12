import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { AdminErrorReportsPanel } from './AdminErrorReportsPanel'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('AdminErrorReportsPanel accessibility', () => {
  test('no axe violations with entries', async () => {
    const item = {
      fp: 'aaaaaaaaaaaa', kind: 'error', message: 'boom', count: 2, firstSeen: '2026-12-12T10:00:00.000Z',
      lastSeen: '2026-12-12T10:00:00.000Z', versions: ['1.0.0'], sources: ['frontend'], pluginIds: [],
      sample: { stack: 'at f (a.js:1:1)' }, resolved: null,
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [item] }), { status: 200 })))
    const { container } = render(<AdminErrorReportsPanel />)
    await screen.findByText('boom')
    expect(await axe(container)).toHaveNoViolations()
  }, 30_000)
})
