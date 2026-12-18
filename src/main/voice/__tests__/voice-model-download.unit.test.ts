import type { VoiceModelStatus } from '@shared/types/voice'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createVoiceModelDownload,
  type VoiceModelDownloadProgress,
  type VoiceModelDownloadSource,
  VoiceModelDownloadStalledError,
  VoiceModelLoadTimeoutError,
} from '../voice-model-download'

const STALL_MS = 60_000
const LOAD_MS = 300_000

interface DownloadCall {
  readonly signal: AbortSignal
  readonly onActivity: (progress: VoiceModelDownloadProgress | null) => void
  readonly onFilesReceived: () => void
  readonly resolve: () => void
  readonly reject: (error: unknown) => void
}

/** A model host and cache: each `download` waits until the test settles it. */
function fakeSource(cached = false) {
  const calls: DownloadCall[] = []
  const state = { cached }
  const source: VoiceModelDownloadSource = {
    isCached: vi.fn(async () => state.cached),
    download: vi.fn(
      ({ signal, onActivity, onFilesReceived }) =>
        new Promise<void>((resolve, reject) => {
          calls.push({
            signal,
            onActivity,
            onFilesReceived,
            resolve: () => {
              state.cached = true
              resolve()
            },
            reject,
          })
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
    ),
  }
  return { source, calls, state }
}

function startDownload(source: VoiceModelDownloadSource) {
  const published: VoiceModelStatus[] = []
  const download = createVoiceModelDownload({
    source,
    publish: (status) => published.push(status),
    stallTimeoutMs: STALL_MS,
    loadTimeoutMs: LOAD_MS,
    describeFailure: (error) => {
      if (error instanceof VoiceModelDownloadStalledError) return 'stalled'
      if (error instanceof VoiceModelLoadTimeoutError) return 'load timed out'
      return `failed: ${String(error)}`
    },
  })
  return { download, published }
}

describe('createVoiceModelDownload (#464)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('downloads nothing when the model is cached', async () => {
    const { source } = fakeSource(true)
    const { download, published } = startDownload(source)

    expect(download.prepare()).toEqual({ state: 'checking' })
    await download.settled()

    expect(source.download).not.toHaveBeenCalled()
    expect(published).toEqual([{ state: 'checking' }, { state: 'ready' }])
    expect(download.prepare()).toEqual({ state: 'ready' })
    expect(source.isCached).toHaveBeenCalledOnce()
  })

  it('reports the bytes across the files, published once per whole percent', async () => {
    const { source, calls } = fakeSource()
    const { download, published } = startDownload(source)
    download.prepare()
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    const call = calls[0]
    if (!call) throw new Error('No download started.')

    call.onActivity({ loadedBytes: 10, totalBytes: 1000 })
    call.onActivity({ loadedBytes: 15, totalBytes: 1000 })
    call.onActivity(null)
    call.onActivity({ loadedBytes: 420, totalBytes: 1000 })

    expect(download.status()).toEqual({ state: 'downloading', loadedBytes: 420, totalBytes: 1000 })
    expect(published).toEqual([
      { state: 'checking' },
      { state: 'downloading', loadedBytes: 0, totalBytes: 0 },
      { state: 'downloading', loadedBytes: 10, totalBytes: 1000 },
      { state: 'downloading', loadedBytes: 420, totalBytes: 1000 },
    ])

    call.resolve()
    await download.settled()
    expect(download.status()).toEqual({ state: 'ready' })
  })

  it('starts one download however often it is asked', async () => {
    const { source, calls } = fakeSource()
    const { download } = startDownload(source)
    download.prepare()
    await vi.waitFor(() => expect(calls).toHaveLength(1))

    expect(download.prepare()).toMatchObject({ state: 'downloading' })
    expect(source.download).toHaveBeenCalledOnce()
  })

  it('aborts and fails a download that receives nothing for the stall timeout', async () => {
    const { source, calls } = fakeSource()
    const { download } = startDownload(source)
    download.prepare()
    await vi.advanceTimersByTimeAsync(0)
    const call = calls[0]
    if (!call) throw new Error('No download started.')

    await vi.advanceTimersByTimeAsync(STALL_MS - 1)
    call.onActivity({ loadedBytes: 1, totalBytes: 100 })
    await vi.advanceTimersByTimeAsync(STALL_MS - 1)
    expect(download.status()).toMatchObject({ state: 'downloading' })

    await vi.advanceTimersByTimeAsync(1)
    expect(call.signal.aborted).toBe(true)
    expect(download.status()).toEqual({ state: 'failed', message: 'stalled' })
    await download.settled()
  })

  it('gives the received files the longer load timeout, until a file downloads again', async () => {
    const { source, calls } = fakeSource()
    const { download } = startDownload(source)
    download.prepare()
    await vi.advanceTimersByTimeAsync(0)
    const call = calls[0]
    if (!call) throw new Error('No download started.')

    call.onActivity({ loadedBytes: 100, totalBytes: 100 })
    call.onFilesReceived()
    await vi.advanceTimersByTimeAsync(LOAD_MS - 1)
    expect(download.status()).toMatchObject({ state: 'downloading' })

    call.onActivity(null)
    await vi.advanceTimersByTimeAsync(STALL_MS)
    expect(download.status()).toEqual({ state: 'failed', message: 'stalled' })
    await download.settled()
  })

  it('fails received files that never finish loading', async () => {
    const { source, calls } = fakeSource()
    const { download } = startDownload(source)
    download.prepare()
    await vi.advanceTimersByTimeAsync(0)
    const call = calls[0]
    if (!call) throw new Error('No download started.')

    call.onFilesReceived()
    await vi.advanceTimersByTimeAsync(LOAD_MS)

    expect(call.signal.aborted).toBe(true)
    expect(download.status()).toEqual({ state: 'failed', message: 'load timed out' })
    await download.settled()
  })

  it('fails without retrying, and Retry starts the download again', async () => {
    const { source, calls } = fakeSource()
    const { download } = startDownload(source)
    download.prepare()
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    calls[0]?.reject(new Error('fetch failed'))
    await download.settled()
    expect(download.status()).toEqual({
      state: 'failed',
      message: 'failed: Error: fetch failed',
    })

    await vi.advanceTimersByTimeAsync(10 * STALL_MS)
    expect(source.download).toHaveBeenCalledOnce()

    expect(download.prepare()).toEqual({ state: 'checking' })
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    calls[1]?.resolve()
    await download.settled()
    expect(download.status()).toEqual({ state: 'ready' })
  })

  it('starts an interrupted download again on the next launch', async () => {
    const { source, calls } = fakeSource()
    const firstLaunch = startDownload(source)
    firstLaunch.download.prepare()
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    // The app quits here: nothing settles the first download.

    const secondLaunch = startDownload(source)
    secondLaunch.download.prepare()
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    calls[1]?.resolve()
    await secondLaunch.download.settled()

    expect(secondLaunch.download.status()).toEqual({ state: 'ready' })
    const thirdLaunch = startDownload(source)
    thirdLaunch.download.prepare()
    await thirdLaunch.download.settled()
    expect(source.download).toHaveBeenCalledTimes(2)
    expect(thirdLaunch.download.status()).toEqual({ state: 'ready' })
  })

  it('is ready once the model loads some other way, ending the attempt under way', async () => {
    const { source, calls } = fakeSource()
    const { download, published } = startDownload(source)
    download.prepare()
    await vi.waitFor(() => expect(calls).toHaveLength(1))

    download.markReady()

    expect(calls[0]?.signal.aborted).toBe(true)
    await download.settled()
    expect(download.status()).toEqual({ state: 'ready' })
    expect(published.map((status) => status.state)).not.toContain('failed')
  })
})
