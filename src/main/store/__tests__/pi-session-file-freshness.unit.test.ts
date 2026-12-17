import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runPlatformEffect } from '../../platform/platform-services'
import { statPiSessionFile } from '../pi-session-file-freshness'
import { fileModifiedMs } from '../../platform/platform-file-errors'

let root = ''
let file = ''

const HEADER = JSON.stringify({ type: 'session', version: 3, id: 'session', cwd: '/tmp/x' })
const ENTRY = JSON.stringify({ type: 'message', id: 'a', parentId: null })
/** A file time with a fraction of a millisecond, as most file systems record it. */
const FRACTIONAL_TIME = new Date(1_700_000_000_123.456)

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-pi-file-freshness-'))
  file = path.join(root, 'session.jsonl')
  await fs.writeFile(file, `${HEADER}\n${ENTRY}\n`)
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('a Pi session file state', () => {
  it('reads the file time in whole milliseconds, as the Pi adapter fingerprints it', async () => {
    await fs.utimes(file, FRACTIONAL_TIME, FRACTIONAL_TIME)
    const adapterTime = await runPlatformEffect(
      Effect.map(
        FileSystem.FileSystem.use((platformFs) => platformFs.stat(file)),
        fileModifiedMs,
      ),
    )

    const state = await statPiSessionFile(file)

    expect(state?.mtimeMs).toBe(adapterTime)
    expect(Number.isInteger(state?.mtimeMs)).toBe(true)
    expect(state?.size).toBe((await fs.stat(file)).size)
    expect(state?.tail).toMatchObject({ lastEntryId: 'a' })
  })

  it('reads an unchanged file as unchanged', async () => {
    const first = await statPiSessionFile(file)
    const second = await statPiSessionFile(file)

    expect(second).toEqual(first)
  })

  it('is null for a file Pi has not written yet', async () => {
    expect(await statPiSessionFile(path.join(root, 'missing.jsonl'))).toBeNull()
    expect(await statPiSessionFile(undefined)).toBeNull()
  })
})
