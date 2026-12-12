import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReportQueue } from './queue'
import { FLUSH_INTERVAL_MS, startTransport, type Transport } from './transport'

describe('startTransport', () => {
  let queue: ReportQueue
  let transport: Transport
  let send: ReturnType<typeof vi.fn>

  const start = (): Transport =>
    startTransport({ queue, send: send as never, session: 's', version: '1.0.0', browser: 'Firefox 140' })

  beforeEach(() => {
    vi.useFakeTimers()
    queue = new ReportQueue({ page: () => '/', now: () => Date.now() })
    send = vi.fn().mockResolvedValue(204)
  })

  afterEach(() => {
    transport?.stop()
    vi.useRealTimers()
  })

  it('sends queued reports on the interval, with the batch metadata', async () => {
    transport = start()
    queue.add({ kind: 'error', message: 'boom' })
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    expect(send).toHaveBeenCalledTimes(1)
    const [batch, keepalive] = send.mock.calls[0] as [{ session: string; version: string; browser: string; reports: unknown[] }, boolean]
    expect(batch).toMatchObject({ session: 's', version: '1.0.0', browser: 'Firefox 140' })
    expect(batch.reports).toHaveLength(1)
    expect(keepalive).toBe(false)
  })

  it('sends nothing when the queue is empty', async () => {
    transport = start()
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS * 3)
    expect(send).not.toHaveBeenCalled()
  })

  it('flushes with keepalive when the page is hidden', async () => {
    transport = start()
    queue.add({ kind: 'error', message: 'boom' })
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledWith(expect.anything(), true)
  })

  it('stops for good after a 403 (feature off)', async () => {
    send.mockResolvedValue(403)
    transport = start()
    queue.add({ kind: 'error', message: 'one' })
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    expect(transport.isDisabled()).toBe(true)
    queue.add({ kind: 'error', message: 'two' })
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS * 3)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('keeps the batch after a 401 (not signed in yet)', async () => {
    send.mockResolvedValueOnce(401).mockResolvedValue(204)
    transport = start()
    queue.add({ kind: 'error', message: 'early' })
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('drops the batch after a network failure and stays silent', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    send.mockRejectedValue(new TypeError('Failed to fetch'))
    transport = start()
    queue.add({ kind: 'error', message: 'lost' })
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS * 3)
    expect(send).toHaveBeenCalledTimes(1)
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
    warnSpy.mockRestore()
  })

  it('does not send in parallel', async () => {
    let resolve: (n: number) => void = () => undefined
    send.mockReturnValueOnce(new Promise<number>((r) => { resolve = r }))
    transport = start()
    queue.add({ kind: 'error', message: 'a' })
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    queue.add({ kind: 'error', message: 'b different' })
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    expect(send).toHaveBeenCalledTimes(1)
    resolve(204)
    await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS)
    expect(send).toHaveBeenCalledTimes(2)
  })
})
