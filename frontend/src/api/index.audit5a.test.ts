import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ApiClient } from './index'

describe('ApiClient audit 5a', () => {
  let client: ApiClient
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    client = new ApiClient()
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('error body without the API shape', () => {
    it('falls back to a status message instead of undefined code and message', async () => {
      client.setCsrfToken('c')
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'bad gateway' }), { status: 502 }))
      await expect(client.fetchVaults()).rejects.toEqual({
        code: 'INTERNAL_ERROR',
        message: 'Request failed with status 502',
      })
    })

    it('handles a JSON string body', async () => {
      fetchMock.mockResolvedValue(new Response(JSON.stringify('nope'), { status: 500 }))
      await expect(client.fetchVaults()).rejects.toEqual({
        code: 'INTERNAL_ERROR',
        message: 'Request failed with status 500',
      })
    })
  })

  describe('network failure', () => {
    it('throws an error with a code and the reason, not a bare TypeError', async () => {
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
      await expect(client.fetchVaults()).rejects.toEqual({
        code: 'NETWORK_ERROR',
        message: 'Network request failed: Failed to fetch',
      })
    })

    it('lets an abort through unchanged', async () => {
      const abort = new DOMException('aborted', 'AbortError')
      fetchMock.mockRejectedValue(abort)
      await expect(client.fetchVaults()).rejects.toBe(abort)
    })

    it('maps a failed login the same way', async () => {
      fetchMock.mockRejectedValue(new TypeError('NetworkError when attempting to fetch resource.'))
      await expect(client.login('a', 'b')).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
    })
  })

  describe('successful answer that is not JSON', () => {
    it('names the status instead of throwing a SyntaxError', async () => {
      fetchMock.mockResolvedValue(new Response('<!doctype html><title>app</title>', { status: 200 }))
      await expect(client.fetchVaults()).rejects.toEqual({
        code: 'INVALID_RESPONSE',
        message: 'Server answered with status 200, but the body is not valid JSON',
      })
    })

    it('does the same for plugin settings and keychain values', async () => {
      fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }))
      await expect(client.loadSettings('v', 'p')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
      fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }))
      await expect(client.getKeychainSecret('v', 's')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    })
  })

  describe('uploads recover from a missing CSRF token', () => {
    it('fetches the token and repeats an image paste upload once', async () => {
      const file = new File(['x'], 'a.png', { type: 'image/png' })
      fetchMock
        .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'CSRF_INVALID', message: 'x' }), { status: 403 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({
          user: { userId: 'u' }, csrfToken: 'fresh', expiresAt: '2030-01-01T00:00:00Z',
        }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ uploaded: [{ fileName: 'a.png', path: 'a.png' }] }), { status: 200 }))

      const result = await client.uploadImagePaste('v1', file, '')

      expect(result.uploaded).toHaveLength(1)
      const retry = fetchMock.mock.calls[2] as [string, RequestInit]
      expect((retry[1].headers as Record<string, string>)['X-CSRF-Token']).toBe('fresh')
    })

    it('sends X-Client-Id with an upload', async () => {
      client.setCsrfToken('c')
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ uploaded: [] }), { status: 200 }))
      await client.uploadFiles('v1', [new File(['x'], 'a.md')], '')
      const init = fetchMock.mock.calls[0]?.[1] as RequestInit
      expect((init.headers as Record<string, string>)['X-Client-Id']).toBeTruthy()
    })
  })

  describe('search cancellation', () => {
    it('hands the abort signal to fetch', async () => {
      client.setCsrfToken('c')
      fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ results: [] }), { status: 200 })))
      const controller = new AbortController()
      await client.searchVault('v1', { query: 'a' }, controller.signal)
      await client.searchMultiVault({ query: 'a' }, controller.signal)
      expect((fetchMock.mock.calls[0]?.[1] as RequestInit).signal).toBe(controller.signal)
      expect((fetchMock.mock.calls[1]?.[1] as RequestInit).signal).toBe(controller.signal)
    })
  })

  describe('plugin README', () => {
    it('throws when the upstream answered with an error status', async () => {
      client.setCsrfToken('c')
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ status: 404, headers: {}, text: '404: Not Found' }), { status: 200 }))
      await expect(client.getPluginReadme('a/b')).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' })
    })

    it('returns the text on 200', async () => {
      client.setCsrfToken('c')
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ status: 200, headers: {}, text: '# Hi' }), { status: 200 }))
      await expect(client.getPluginReadme('a/b')).resolves.toBe('# Hi')
    })
  })

  describe('plugin id in the URL path', () => {
    it('encodes the id so it cannot change the route', async () => {
      client.setCsrfToken('c')
      fetchMock.mockResolvedValue(new Response('{}', { status: 200 }))
      await client.getPlugin('v1', '../x?y')
      expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/vaults/v1/plugins/..%2Fx%3Fy')
    })
  })

  describe('review follow-ups', () => {
    it('rejects a README answer whose status is not a number', async () => {
      client.setCsrfToken('c')
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ headers: {}, text: 'x' }), { status: 200 }))
      await expect(client.getPluginReadme('a/b')).rejects.toMatchObject({
        code: 'UPSTREAM_ERROR',
        message: 'GitHub answered with status undefined for the README of a/b',
      })
    })

    const file = new File(['x'], 'a.bin')
    it.each([
      ['uploadFiles', (c: ApiClient) => c.uploadFiles('v1', [file], ''), '/api/v1/vaults/v1/upload'],
      ['uploadImagePaste', (c: ApiClient) => c.uploadImagePaste('v1', file, ''), '/api/v1/vaults/v1/upload?paste=true'],
      ['transcribe', (c: ApiClient) => c.transcribe('v1', new Blob(['x'])), '/api/v1/vaults/v1/transcribe'],
      ['uploadPlugin', (c: ApiClient) => c.uploadPlugin('v1', file), '/api/v1/vaults/v1/plugins'],
      ['sendWhatsAppFile', (c: ApiClient) => c.sendWhatsAppFile('chat', file, ''), '/api/v1/whatsapp/chats/chat/send-file'],
      ['importTimeline', (c: ApiClient) => c.importTimeline(file), '/api/v1/timeline/import'],
    ])('%s repeats once with the restored CSRF token and sends X-Client-Id', async (_name, call, url) => {
      fetchMock
        .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'CSRF_INVALID', message: 'x' }), { status: 403 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ user: { userId: 'u' }, csrfToken: 'fresh', expiresAt: 'x' }), { status: 200 }))
        .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      await call(client)
      expect(fetchMock).toHaveBeenCalledTimes(3)
      const first = fetchMock.mock.calls[0] as [string, RequestInit]
      const retry = fetchMock.mock.calls[2] as [string, RequestInit]
      expect(first[0]).toBe(url)
      expect(retry[0]).toBe(url)
      expect((retry[1].headers as Record<string, string>)['X-CSRF-Token']).toBe('fresh')
      expect((retry[1].headers as Record<string, string>)['X-Client-Id']).toBeTruthy()
    })

    it('passes an abort with another reason through unchanged', async () => {
      const controller = new AbortController()
      controller.abort('stop')
      fetchMock.mockRejectedValue('stop')
      await expect(client.searchVault('v1', { query: 'a' }, controller.signal)).rejects.toBe('stop')
    })

    it('surfaces an abort as AbortError through request()', async () => {
      const controller = new AbortController()
      fetchMock.mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      }))
      const pending = client.searchMultiVault({ query: 'a' }, controller.signal)
      controller.abort()
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    })

    it.each([
      ['deletePlugin', (c: ApiClient) => c.deletePlugin('v1', '../x?y'), '/api/v1/vaults/v1/plugins/..%2Fx%3Fy'],
      ['loadBundle', (c: ApiClient) => c.loadBundle('v1', '../x?y'), '/api/v1/vaults/v1/plugins/..%2Fx%3Fy/bundle'],
      ['loadStyles', (c: ApiClient) => c.loadStyles('v1', '../x?y'), '/api/v1/vaults/v1/plugins/..%2Fx%3Fy/styles'],
      ['loadSettings', (c: ApiClient) => c.loadSettings('v1', '../x?y'), '/api/v1/vaults/v1/plugins/..%2Fx%3Fy/settings'],
      ['saveSettings', (c: ApiClient) => c.saveSettings('v1', '../x?y', {}), '/api/v1/vaults/v1/plugins/..%2Fx%3Fy/settings'],
    ])('%s encodes the plugin id', async (_name, call, url) => {
      client.setCsrfToken('c')
      fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })))
      await call(client)
      expect(fetchMock.mock.calls[0]?.[0]).toBe(url)
    })
  })
})
