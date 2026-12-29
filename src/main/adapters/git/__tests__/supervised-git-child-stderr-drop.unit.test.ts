import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'
import {
  type ChildProcessHandle,
  ChildProcessSpawner,
  ExitCode,
  ProcessId,
} from 'effect/process/ChildProcessSpawner'
import { describe, expect, it } from 'vitest'
import { runSupervisedGit } from '../supervised-git-child'

const MAX_BUFFER_BYTES = 64
const CHUNK_COUNT = 6
const CHUNK_LENGTH = 32
const FAKE_PID = 12_345

describe('runSupervisedGit with stderrPastLimit="drop"', () => {
  it('keeps draining stderr and firing onStderrChunk past maxBuffer while capping retained text', async () => {
    const encoder = new TextEncoder()
    const chunks = Array.from({ length: CHUNK_COUNT }, (_, index) =>
      encoder.encode(`chunk-${String(index).padStart(2, '0')}-${'x'.repeat(CHUNK_LENGTH)}\n`),
    )
    const observed: string[] = []

    const handle = fromPartial<ChildProcessHandle>({
      pid: ProcessId(FAKE_PID),
      stdin: Sink.drain,
      stdout: Stream.empty,
      stderr: Stream.fromIterable(chunks),
      all: Stream.empty,
      getInputFd: () => Sink.drain,
      getOutputFd: () => Stream.empty,
      isRunning: Effect.succeed(false),
      exitCode: Effect.succeed(ExitCode(0)),
      exitStatus: Effect.succeed({ _tag: 'Exited', code: ExitCode(0) }),
      kill: () => Effect.void,
      unref: Effect.void,
    })
    const spawnerLayer = Layer.succeed(
      ChildProcessSpawner,
      fromPartial<ChildProcessSpawner['Service']>({
        spawn: () => Effect.succeed(handle),
      }),
    )

    const result = await Effect.runPromise(
      runSupervisedGit({
        cwd: '/work',
        args: ['clone', '--progress'],
        env: {},
        maxBuffer: MAX_BUFFER_BYTES,
        stderrPastLimit: 'drop',
        onStderrChunk: (chunk) => observed.push(chunk),
        supervise: () => ({
          dispose: () => undefined,
          gone: () => Promise.resolve(),
          stoppedBy: () => null,
        }),
      }).pipe(Effect.provide(spawnerLayer)),
    )

    expect(result.maxBufferExceeded).toBe(false)
    expect(result.error).toBeNull()
    expect(result.exit).toEqual({ _tag: 'Exited', code: 0 })
    // Every chunk past maxBuffer was drained and observed by onStderrChunk.
    expect(observed).toHaveLength(CHUNK_COUNT)
    expect(observed.at(-1)).toContain('chunk-05-')
    // Retained stderr is capped at maxBuffer bytes.
    expect(Buffer.byteLength(result.stderr, 'utf8')).toBeLessThanOrEqual(MAX_BUFFER_BYTES)
  })
})
