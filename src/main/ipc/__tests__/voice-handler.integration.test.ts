import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFileSystemOverrides } from '../../test-support/platform-file-system'

interface TransformersEnvMock {
  allowLocalModels?: boolean
  allowRemoteModels?: boolean
  cacheDir?: string
  backends?: {
    onnx?: {
      logLevel?: 'verbose' | 'info' | 'warning' | 'error' | 'fatal'
    }
  }
}

const {
  typedHandleMock,
  getPathMock,
  getPreferredSystemLanguagesMock,
  mkdirMock,
  pipelineMock,
  transformersEnv,
} = vi.hoisted(() => {
  const transformersEnv: TransformersEnvMock = {
    backends: {
      onnx: {},
    },
  }

  return {
    typedHandleMock: vi.fn(),
    getPathMock: vi.fn(() => '/tmp/openwaggle-user-data'),
    getPreferredSystemLanguagesMock: vi.fn(() => ['en-US']),
    mkdirMock: vi.fn<FileSystem.FileSystem['makeDirectory']>(() => Effect.void),
    pipelineMock: vi.fn(),
    transformersEnv,
  }
})

vi.mock('../typed-ipc', () => ({
  typedHandle: typedHandleMock,
}))

vi.mock('electron', () => ({
  app: {
    getPath: getPathMock,
    getPreferredSystemLanguages: getPreferredSystemLanguagesMock,
    getSystemLocale: () => '',
  },
}))

vi.mock('@huggingface/transformers', () => ({
  env: transformersEnv,
  pipeline: pipelineMock,
}))

import { registerVoiceHandlers, resetVoiceHandlerForTests } from '../voice-handler'

function registeredHandler(name: string) {
  const call = typedHandleMock.mock.calls.find((c: unknown[]) => c[0] === name)
  const handler = call?.[1]
  if (typeof handler !== 'function') {
    return undefined
  }
  return (...args: unknown[]) => Effect.runPromise(handler(...args))
}

function toPcm16(values: number[]) {
  const bytes = new Uint8Array(values.length * 2)
  const view = new DataView(bytes.buffer)
  for (const [index, value] of values.entries()) {
    const sample = Math.max(-1, Math.min(1, value))
    const int16 = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767)
    view.setInt16(index * 2, int16, true)
  }
  return bytes
}

describe('registerVoiceHandlers', () => {
  let restoreFileSystem = () => {}

  afterEach(() => {
    restoreFileSystem()
  })

  beforeEach(() => {
    typedHandleMock.mockReset()
    getPathMock.mockClear()
    mkdirMock.mockClear()
    restoreFileSystem = installFileSystemOverrides({
      makeDirectory: mkdirMock,
      // A transcription records the model as downloaded; nothing here writes outside the test.
      writeFileString: () => Effect.void,
    }).restore
    pipelineMock.mockReset()
    getPreferredSystemLanguagesMock.mockReturnValue(['en-US'])
    delete transformersEnv.allowLocalModels
    delete transformersEnv.allowRemoteModels
    delete transformersEnv.cacheDir
    if (transformersEnv.backends?.onnx) {
      delete transformersEnv.backends.onnx.logLevel
    }
    resetVoiceHandlerForTests()
  })

  it('registers local voice transcription and returns Whisper base text by default', async () => {
    const transcriber = vi.fn(async (_audio: Float32Array, _options?: object) => ({
      text: 'hello from local whisper',
    }))
    pipelineMock.mockResolvedValue(transcriber)

    registerVoiceHandlers()
    const handler = registeredHandler('voice:transcribe-local')

    expect(handler).toBeDefined()
    const result = fromAny<
      {
        text: string
        model: string
      },
      unknown
    >(await handler?.({}, { pcm16: toPcm16([0.2, -1.3, 0.9]), sampleRate: 16_000 }))

    expect(mkdirMock).toHaveBeenCalledWith('/tmp/openwaggle-user-data/models/transformers', {
      recursive: true,
    })
    expect(pipelineMock).toHaveBeenCalledWith(
      'automatic-speech-recognition',
      'Xenova/whisper-base',
      { dtype: 'fp32' },
    )
    expect(transcriber).toHaveBeenCalledOnce()

    const firstCall = transcriber.mock.calls.at(0)
    expect(firstCall).toBeDefined()
    const transcriberArg = firstCall?.[0]
    expect(transcriberArg).toBeInstanceOf(Float32Array)
    if (!(transcriberArg instanceof Float32Array)) {
      throw new Error('Expected transcriber audio argument to be Float32Array.')
    }
    const normalized = Array.from(transcriberArg)
    expect(normalized[0]).toBeCloseTo(0.2, 3)
    expect(normalized[1]).toBeCloseTo(-1, 3)
    expect(normalized[2]).toBeCloseTo(0.9, 3)
    expect(result).toEqual({
      text: 'hello from local whisper',
      model: 'base',
    })
    expect(transformersEnv.allowLocalModels).toBe(true)
    expect(transformersEnv.allowRemoteModels).toBe(true)
    expect(transformersEnv.cacheDir).toBe('/tmp/openwaggle-user-data/models/transformers')
    expect(transformersEnv.backends?.onnx?.logLevel).toBe('error')
  })

  it('reuses loaded transcriber between requests', async () => {
    const transcriber = vi.fn(async (_audio: Float32Array, _options?: object) => ({
      text: 'ok',
    }))
    pipelineMock.mockResolvedValue(transcriber)

    registerVoiceHandlers()
    const handler = registeredHandler('voice:transcribe-local')

    await handler?.({}, { pcm16: toPcm16([0.1]), sampleRate: 16_000 })
    await handler?.({}, { pcm16: toPcm16([0.2]), sampleRate: 16_000 })

    expect(pipelineMock).toHaveBeenCalledTimes(1)
    expect(transcriber).toHaveBeenCalledTimes(2)
  })

  // #512: transformers.js detects no language, so German speech came back as English text.
  it.each([
    { name: 'the picked language', payload: { language: 'de' }, system: ['en-US'], language: 'de' },
    { name: "the system's language", payload: {}, system: ['de-AT', 'en-US'], language: 'de' },
    {
      name: 'English for an unsupported system language',
      payload: {},
      system: ['ga-IE'],
      language: 'en',
    },
  ])('transcribes with $name on the multilingual model', async ({ payload, system, language }) => {
    getPreferredSystemLanguagesMock.mockReturnValue(system)
    const transcriber = vi.fn(async (_audio: Float32Array, _options?: object) => ({ text: 'ok' }))
    pipelineMock.mockResolvedValue(transcriber)

    registerVoiceHandlers()
    const handler = registeredHandler('voice:transcribe-local')
    await handler?.({}, { pcm16: toPcm16([0.1]), sampleRate: 16_000, ...payload })

    expect(transcriber.mock.calls.at(0)?.[1]).toMatchObject({ task: 'transcribe', language })
  })

  // transformers.js throws "Cannot specify `task` or `language` for an English-only model".
  it('sends no task or language to the English-only tiny model', async () => {
    const transcriber = vi.fn(async (_audio: Float32Array, _options?: object) => ({ text: 'ok' }))
    pipelineMock.mockResolvedValue(transcriber)

    registerVoiceHandlers()
    const handler = registeredHandler('voice:transcribe-local')
    await handler?.(
      {},
      { pcm16: toPcm16([0.1]), sampleRate: 16_000, model: 'tiny', language: 'de' },
    )

    expect(pipelineMock).toHaveBeenCalledWith(
      'automatic-speech-recognition',
      'Xenova/whisper-tiny.en',
      { dtype: 'q8' },
    )
    const options = transcriber.mock.calls.at(0)?.[1]
    expect(options).not.toHaveProperty('task')
    expect(options).not.toHaveProperty('language')
  })

  it("answers the system's voice language", async () => {
    getPreferredSystemLanguagesMock.mockReturnValue(['pt-BR'])

    registerVoiceHandlers()

    await expect(registeredHandler('voice:get-system-language')?.({})).resolves.toBe('pt')
  })

  it('maps model load failures to a clear first-run message', async () => {
    pipelineMock.mockRejectedValue(new Error('network timeout'))

    registerVoiceHandlers()
    const handler = registeredHandler('voice:transcribe-local')

    await expect(handler?.({}, { pcm16: toPcm16([0.1]), sampleRate: 16_000 })).rejects.toThrow(
      'Connect once to download it',
    )
  })

  it('mentions the requested tiny model in load failures', async () => {
    pipelineMock.mockRejectedValue(new Error('network timeout'))

    registerVoiceHandlers()
    const handler = registeredHandler('voice:transcribe-local')

    await expect(
      handler?.({}, { pcm16: toPcm16([0.1]), sampleRate: 16_000, model: 'tiny' }),
    ).rejects.toThrow('Local Whisper tiny model is not available yet')
  })

  it('maps missing sharp binary failures to actionable local setup guidance', async () => {
    pipelineMock.mockRejectedValue(
      new Error(
        'Something went wrong installing the "sharp" module. Cannot find module ../build/Release/sharp-darwin-arm64v8.node',
      ),
    )

    registerVoiceHandlers()
    const handler = registeredHandler('voice:transcribe-local')

    await expect(handler?.({}, { pcm16: toPcm16([0.1]), sampleRate: 16_000 })).rejects.toThrow(
      'pnpm rebuild sharp',
    )
  })
})
