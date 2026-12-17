import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeFileAtomically, writeFileSynced } from '../platform-file-access'
import { type PlatformServices, runPlatformEffect } from '../../platform/platform-services'

let root = ''

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-platform-file-durable-'))
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

/**
 * The platform FileSystem with each step a durable write takes recorded in order: the bytes
 * written, the sync, the close (after the file's own close, when its scope ends) and the rename.
 */
function recordingFileSystem(real: FileSystem.FileSystem, steps: string[]) {
  const recorded: FileSystem.FileSystem = {
    ...real,
    open: (filePath, options) =>
      Effect.gen(function* () {
        // Added before the real open, so it runs after the real close: finalizers run in reverse.
        yield* Effect.addFinalizer(() => Effect.sync(() => steps.push('close')))
        const file = yield* real.open(filePath, options)
        return new Proxy(file, {
          get: (target, property, receiver) => {
            if (property === 'writeAll') {
              return (buffer: Uint8Array) =>
                Effect.tap(target.writeAll(buffer), () =>
                  Effect.sync(() => steps.push(`write ${buffer.byteLength}`)),
                )
            }
            if (property === 'sync') {
              return Effect.tap(target.sync, () => Effect.sync(() => steps.push('sync')))
            }
            return Reflect.get(target, property, receiver)
          },
        })
      }),
    rename: (from, to) =>
      Effect.tap(real.rename(from, to), () => Effect.sync(() => steps.push('rename'))),
  }
  return recorded
}

function withRecording<A, E>(effect: Effect.Effect<A, E, PlatformServices>, steps: string[]) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((real) =>
      Effect.provideService(effect, FileSystem.FileSystem, recordingFileSystem(real, steps)),
    ),
  )
}

const TEXT = 'durable text\n'
const TEXT_BYTES = new TextEncoder().encode(TEXT).byteLength

describe('durable writes', () => {
  it('writeFileSynced syncs the whole text before it closes the file', async () => {
    const steps: string[] = []
    const file = path.join(root, 'synced.txt')
    await withRecording(writeFileSynced(file, TEXT, {}), steps)
    expect(steps).toEqual([`write ${TEXT_BYTES}`, 'sync', 'close'])
    expect(await fs.readFile(file, 'utf8')).toBe(TEXT)
  })

  it('a durable atomic write syncs the temporary file before it closes and renames it', async () => {
    const steps: string[] = []
    const file = path.join(root, 'state', 'value.json')
    await withRecording(writeFileAtomically(file, TEXT, { durable: true }), steps)
    expect(steps).toEqual([`write ${TEXT_BYTES}`, 'sync', 'close', 'rename'])
    expect(await fs.readFile(file, 'utf8')).toBe(TEXT)
    expect(await fs.readdir(path.dirname(file))).toEqual(['value.json'])
  })

  it('an atomic write without durable does not open or sync a file of its own', async () => {
    const steps: string[] = []
    const file = path.join(root, 'plain.json')
    await withRecording(writeFileAtomically(file, TEXT, {}), steps)
    expect(steps).toEqual(['rename'])
  })
})
