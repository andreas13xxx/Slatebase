import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { ToastNotification, showToast, updateToastMessage, dismissToast } from './ToastNotification'

describe('ToastNotification queue (Obsidian 1.16)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows one notice at a time in arrival order and starts the timer when it comes to the front', () => {
    render(<ToastNotification />)
    act(() => {
      showToast('info', 'first', 1000)
      showToast('success', 'second', 1000)
    })
    expect(screen.getByText('first')).toBeTruthy()
    expect(screen.queryByText('second')).toBeNull()

    // second has been waiting 900 ms; its own 1000 ms must not have started yet
    act(() => { vi.advanceTimersByTime(900) })
    expect(screen.getByText('first')).toBeTruthy()

    // first fades after 1000 ms (+300 ms fade), then second comes to the front
    act(() => { vi.advanceTimersByTime(100 + 300) })
    expect(screen.queryByText('first')).toBeNull()
    expect(screen.getByText('second')).toBeTruthy()

    // second stays a full second at the front
    act(() => { vi.advanceTimersByTime(900) })
    expect(screen.getByText('second')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(100 + 300) })
    expect(screen.queryByText('second')).toBeNull()
  })

  it('draws the edges of at most two waiting notices', () => {
    const { container } = render(<ToastNotification />)
    act(() => {
      for (const name of ['a', 'b', 'c', 'd']) showToast('info', name, 5000)
    })
    expect(container.querySelectorAll('.toast-notification-edge')).toHaveLength(2)
    expect(container.querySelectorAll('.toast-notification-item')).toHaveLength(1)
  })

  it('lets a persistent notice yield to timed ones and keeps it until dismissed', () => {
    render(<ToastNotification />)
    let persistentId = ''
    act(() => {
      persistentId = showToast('info', 'indexing', 0)
      showToast('success', 'saved', 1000)
    })
    expect(screen.getByText('saved')).toBeTruthy()
    expect(screen.queryByText('indexing')).toBeNull()

    act(() => { vi.advanceTimersByTime(1300) })
    expect(screen.getByText('indexing')).toBeTruthy()

    act(() => { vi.advanceTimersByTime(60000) })
    expect(screen.getByText('indexing')).toBeTruthy()

    act(() => { dismissToast(persistentId); vi.advanceTimersByTime(300) })
    expect(screen.queryByText('indexing')).toBeNull()
  })

  it('updates the message of the notice in place', () => {
    render(<ToastNotification />)
    let id = ''
    act(() => { id = showToast('info', 'before', 0) })
    act(() => { updateToastMessage(id, 'after') })
    expect(screen.getByText('after')).toBeTruthy()
  })

  it('mounts a caller-owned messageEl as the very same element', () => {
    render(<ToastNotification />)
    const el = document.createElement('span')
    el.textContent = 'plugin notice'
    act(() => { showToast('info', 'fallback', 0, el) })
    expect(el.isConnected).toBe(true)
    act(() => { el.textContent = 'rewritten by plugin' })
    expect(screen.getByText('rewritten by plugin')).toBe(el)
  })

  it('announces through a polite status region and has no axe violations', async () => {
    vi.useRealTimers()
    const { container } = render(<ToastNotification />)
    act(() => {
      showToast('error', 'broken', 0)
      showToast('info', 'waiting', 0)
    })
    const region = screen.getByRole('status')
    expect(region.getAttribute('aria-live')).toBe('polite')
    expect(await axe(container)).toHaveNoViolations()
  })
})
