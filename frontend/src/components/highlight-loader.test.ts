import { describe, it, expect } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { getLoadedHighlighter, loadHighlighter, useHighlighter } from './highlight-loader'

describe('highlight-loader', () => {
  it('starts the load on first use and re-renders once the library is there', async () => {
    const { result } = renderHook(() => useHighlighter())
    await waitFor(() => expect(result.current).not.toBeNull())
    expect(result.current?.getLanguage('javascript')).toBeTruthy()
  })

  it('loads the library only once', async () => {
    const first = loadHighlighter()
    const second = loadHighlighter()
    expect(first).toBe(second)
    expect(await first).toBe(getLoadedHighlighter())
  })
})
