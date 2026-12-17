import { describe, expect, it, vi } from 'vitest'
import { isDailyNoteMissing } from './zones'
import type { DailyNoteLookup } from './zones'

function lookup(fetchFileContent: () => Promise<unknown>): DailyNoteLookup {
  return {
    apiClient: { fetchFileContent: vi.fn(fetchFileContent), getVaultConfig: vi.fn().mockResolvedValue({ dailyNoteFormat: 'YYYY-MM-DD' }) },
    vaultId: 'v1',
  } as unknown as DailyNoteLookup
}

describe('isDailyNoteMissing', () => {
  it('is false when the note exists', async () => {
    expect(await isDailyNoteMissing(lookup(() => Promise.resolve({})))).toBe(false)
  })

  it('is true only for an explicit FILE_NOT_FOUND', async () => {
    expect(await isDailyNoteMissing(lookup(() => Promise.reject({ code: 'FILE_NOT_FOUND', message: 'x' })))).toBe(true)
  })

  it('passes any other failure on instead of claiming the note is missing', async () => {
    await expect(isDailyNoteMissing(lookup(() => Promise.reject({ code: 'INTERNAL_ERROR', message: 'x' })))).rejects.toEqual({ code: 'INTERNAL_ERROR', message: 'x' })
  })
})
