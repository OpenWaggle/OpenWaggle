import { existsSync } from 'node:fs'
import path from 'node:path'
import type { VoiceModelStatus } from '@shared/types/voice'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'

const { typedHandleMock, getPathMock, pipelineMock, broadcastMock, transformersEnv } = vi.hoisted(
  () => ({
    typedHandleMock: vi.fn(),
    getPathMock: vi.fn(() => ''),
    pipelineMock: vi.fn(),
    broadcastMock: vi.fn(),
    transformersEnv: {
      backends: { onnx: {} },
      fetch: vi.fn(async (_input: string | URL, _init?: RequestInit) => new Response('')),
    },
  }),
)

vi.mock('../typed-ipc', () => ({ typedHandle: typedHandleMock }))
vi.mock('../../utils/broadcast', () => ({ broadcastToWindows: broadcastMock }))
vi.mock('electron', () => ({
  app: {
    getPath: getPathMock,
    getPreferredSystemLanguages: () => ['en-US'],
    getSystemLocale: () => '',
  },
}))
vi.mock('@huggingface/transformers', () => ({ env: transformersEnv, pipeline: pipelineMock }))

import { registerVoiceHandlers, resetVoiceHandlerForTests } from '../voice-handler'
import {
  VoiceModelDownloadStalledError,
  VoiceModelLoadTimeoutError,
} from '../../voice/voice-model-download'
import { describeVoiceModelFailure } from '../../voice/voice-model'

/** The fetch transformers.js was given, before OpenWaggle wraps it with the download's signal. */
const hostFetch = transformersEnv.fetch

function handle(name: string, ...args: unknown[]) {
  const handler: unknown = typedHandleMock.mock.calls.find(
    (call: unknown[]) => call[0] === name,
  )?.[1]
  if (typeof handler !== 'function') throw new Error(`No handler for ${name}.`)
  return Effect.runPromise(handler({}, ...args))
}

function broadcastStatuses() {
  return broadcastMock.mock.calls
    .filter((call: unknown[]) => call[0] === 'voice:model-status-changed')
    .map((call: unknown[]) => call[1])
}

const transcriber = vi.fn(async () => ({ text: 'hello' }))
const ONE_SAMPLE = { pcm16: new Uint8Array([0, 16]), sampleRate: 16_000 }

/** A pipeline that reports the files transformers.js loads, as `progress_total` does. */
function downloadingPipeline(dispose = vi.fn(async () => undefined)) {
  return async (
    _task: string,
    _model: string,
    options?: { progress_callback?: (info: object) => void },
  ) => {
    const report = options?.progress_callback
    if (!report) return transcriber
    report({ status: 'initiate', name: 'Xenova/whisper-base', file: 'config.json' })
    report({ status: 'progress_total', name: 'Xenova/whisper-base', loaded: 42, total: 100 })
    report({ status: 'progress_total', name: 'Xenova/whisper-base', loaded: 100, total: 100 })
    return Object.assign(vi.fn(), { dispose })
  }
}

async function waitForModelState(state: VoiceModelStatus['state']) {
  await vi.waitFor(async () =>
    expect(await handle('voice:get-model-status')).toMatchObject({ state }),
  )
}

/** A fresh process with its own user data; called inside each test, which removes the folder. */
async function launch() {
  const userData = await temporaryTestDirectory('voice-model-')
  getPathMock.mockReturnValue(userData)
  resetVoiceHandlerForTests()
  registerVoiceHandlers()
  return userData
}

/** The voice model's background download over IPC (#464). */
describe('voice model handlers', () => {
  beforeEach(() => {
    typedHandleMock.mockReset()
    broadcastMock.mockReset()
    pipelineMock.mockReset()
    transcriber.mockClear()
  })

  it('downloads with progress across the files, then transcribes from the cache', async () => {
    const userData = await launch()
    const dispose = vi.fn(async () => undefined)
    pipelineMock.mockImplementation(downloadingPipeline(dispose))

    await expect(handle('voice:get-model-status')).resolves.toEqual({ state: 'idle' })
    await expect(handle('voice:prepare-model')).resolves.toEqual({ state: 'checking' })
    await waitForModelState('ready')

    expect(broadcastStatuses()).toEqual([
      { state: 'checking' },
      { state: 'downloading', loadedBytes: 0, totalBytes: 0 },
      { state: 'downloading', loadedBytes: 42, totalBytes: 100 },
      { state: 'downloading', loadedBytes: 100, totalBytes: 100 },
      { state: 'ready' },
    ])
    // The download's pipeline is released; transcription loads its own.
    expect(dispose).toHaveBeenCalledOnce()
    const marker = path.join(userData, 'models', 'transformers', 'Xenova', 'whisper-base')
    expect(existsSync(path.join(marker, '.openwaggle-downloaded-fp32'))).toBe(true)

    await expect(handle('voice:transcribe-local', ONE_SAMPLE)).resolves.toEqual({
      text: 'hello',
      model: 'base',
    })
    expect(pipelineMock).toHaveBeenLastCalledWith(
      'automatic-speech-recognition',
      'Xenova/whisper-base',
      { dtype: 'fp32' },
    )

    // The next launch finds the model and downloads nothing.
    resetVoiceHandlerForTests()
    pipelineMock.mockClear()
    await handle('voice:prepare-model')
    await waitForModelState('ready')
    expect(pipelineMock).not.toHaveBeenCalled()
  })

  it('reports a failed download and downloads again on Retry', async () => {
    await launch()
    pipelineMock.mockRejectedValueOnce(
      new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }),
    )

    await handle('voice:prepare-model')
    await waitForModelState('failed')
    await expect(handle('voice:get-model-status')).resolves.toEqual({
      state: 'failed',
      message: "Couldn't download the voice model: fetch failed (ENOTFOUND)",
    })

    pipelineMock.mockImplementation(downloadingPipeline())
    await expect(handle('voice:prepare-model')).resolves.toEqual({ state: 'checking' })
    await waitForModelState('ready')
  })

  it('transcribes after the download under way instead of downloading twice', async () => {
    await launch()
    let finishDownload = () => {}
    pipelineMock.mockImplementation(
      async (_task: string, _model: string, options?: { progress_callback?: unknown }) => {
        if (!options?.progress_callback) return transcriber
        await new Promise<void>((resolve) => {
          finishDownload = resolve
        })
        return vi.fn()
      },
    )

    await handle('voice:prepare-model')
    await vi.waitFor(() => expect(pipelineMock).toHaveBeenCalledOnce())
    const transcription = handle('voice:transcribe-local', ONE_SAMPLE)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(pipelineMock).toHaveBeenCalledOnce()

    finishDownload()
    await expect(transcription).resolves.toMatchObject({ text: 'hello' })
    expect(pipelineMock).toHaveBeenCalledTimes(2)
  })

  it("aborts only the download's own requests, never a transcription load beside it", async () => {
    await launch()
    hostFetch.mockClear()
    let releaseTranscriberLoad = () => {}
    pipelineMock.mockImplementation(
      async (_task: string, _model: string, options?: { progress_callback?: unknown }) => {
        if (options?.progress_callback) {
          await transformersEnv.fetch('https://example.test/download')
          return new Promise(() => {})
        }
        await new Promise<void>((resolve) => {
          releaseTranscriberLoad = resolve
        })
        await transformersEnv.fetch('https://example.test/transcription')
        return transcriber
      },
    )

    // A transcription starts before the download; the download then starts beside it.
    const transcription = handle('voice:transcribe-local', ONE_SAMPLE)
    await vi.waitFor(() => expect(pipelineMock).toHaveBeenCalledOnce())
    await handle('voice:prepare-model')
    await vi.waitFor(() => expect(hostFetch).toHaveBeenCalledOnce())
    releaseTranscriberLoad()
    await expect(transcription).resolves.toMatchObject({ text: 'hello' })

    const signalOf = (url: string) =>
      hostFetch.mock.calls.find((call) => call[0] === url)?.[1]?.signal
    expect(signalOf('https://example.test/download')).toBeInstanceOf(AbortSignal)
    expect(signalOf('https://example.test/transcription')).toBeUndefined()
  })

  it('describes a stalled download and a load that timed out in seconds and minutes', () => {
    expect(describeVoiceModelFailure(new VoiceModelDownloadStalledError(60_000))).toBe(
      'The voice model download stalled: nothing arrived for 60 seconds.',
    )
    expect(describeVoiceModelFailure(new VoiceModelLoadTimeoutError(300_000))).toBe(
      'The voice model downloaded but did not load within 5 minutes.',
    )
  })
})
