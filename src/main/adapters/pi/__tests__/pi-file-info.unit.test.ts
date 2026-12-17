import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { orWhenNotFound, pathExists, readFileBytes } from '../pi-file-info'
import { fileModifiedMs, fileSizeBytes } from '../../../platform/platform-file-errors'

let directory = ''

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'openwaggle-pi-file-info-'))
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

function stat(file: string) {
  return runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.stat(file)))
}

describe('reading what a Pi file holds', () => {
  it('gives the modification time in whole milliseconds, and the size in bytes', async () => {
    const file = path.join(directory, 'session.jsonl')
    writeFileSync(file, 'é\n')
    // A time with a fraction of a millisecond, as file systems with nanosecond times keep.
    utimesSync(file, 1_700_000_000.1234567, 1_700_000_000.1234567)

    const info = await stat(file)

    expect(fileModifiedMs(info)).toBe(Math.floor(statSync(file).mtimeMs))
    expect(fileSizeBytes(info)).toBe(3)
  })

  it('reads the bytes asked for from an offset, and fewer where the file ends sooner', async () => {
    const file = path.join(directory, 'session.jsonl')
    writeFileSync(file, 'abcdef')

    const read = (count: number, offset?: number) =>
      runPlatformEffect(readFileBytes(file, count, offset)).then((bytes) =>
        Buffer.from(bytes).toString('utf8'),
      )

    expect(await read(3)).toBe('abc')
    expect(await read(3, 2)).toBe('cde')
    expect(await read(10, 4)).toBe('ef')
    expect(await read(3, 6)).toBe('')
  })

  it('reads a missing path as the fallback, and keeps any other failure', async () => {
    const missing = path.join(directory, 'missing.jsonl')
    const stated = (file: string) =>
      orWhenNotFound(
        FileSystem.FileSystem.use((fs) => fs.stat(file)).pipe(Effect.as('there')),
        () => 'missing',
      )

    expect(await runPlatformEffect(stated(missing))).toBe('missing')
    // A path through a file is not a missing path: it fails as something else.
    const throughFile = path.join(directory, 'file')
    writeFileSync(throughFile, '')
    await expect(runPlatformEffect(stated(path.join(throughFile, 'child')))).rejects.toThrow()
  })

  it('tells a path that is there from one that is not', async () => {
    expect(await runPlatformEffect(pathExists(directory))).toBe(true)
    expect(await runPlatformEffect(pathExists(path.join(directory, 'missing')))).toBe(false)
  })
})
