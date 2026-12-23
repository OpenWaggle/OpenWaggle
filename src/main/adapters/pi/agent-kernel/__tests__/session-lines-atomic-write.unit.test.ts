import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  rekeySessionLines,
  sessionFileState,
  writeSessionLinesAtomically,
} from '../fork-entry-identity'

let directory = ''
let file = ''

const NANOSECONDS_PER_MILLISECOND = 1_000_000n
/** A modification time whose nanoseconds end just below a whole millisecond on Bun. */
const BOUNDARY_SECONDS = 1_797_871_101.477

beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-session-lines-'))
  file = path.join(directory, 'session.jsonl')
  await fs.writeFile(
    file,
    '{"type":"session","id":"s"}\n{"type":"message","id":"a","parentId":null}\n',
  )
})

afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true })
})

describe('writeSessionLinesAtomically', () => {
  it('replaces the file and leaves no temporary file behind', async () => {
    const before = await sessionFileState(file)

    const written = await writeSessionLinesAtomically(file, [{ type: 'session', id: 's' }], {
      unchangedSince: before,
    })

    expect(written).toBe(true)
    expect(await fs.readFile(file, 'utf8')).toBe('{"type":"session","id":"s"}\n')
    expect(await fs.readdir(directory)).toEqual(['session.jsonl'])
  })

  it('keeps an append that raced the rewrite instead of overwriting it', async () => {
    const before = await sessionFileState(file)
    await fs.appendFile(file, '{"type":"message","id":"b","parentId":"a"}\n')
    const appended = await fs.readFile(file, 'utf8')

    const written = await writeSessionLinesAtomically(file, [{ type: 'session', id: 's' }], {
      unchangedSince: before,
    })

    expect(written).toBe(false)
    expect(await fs.readFile(file, 'utf8')).toBe(appended)
    expect(await fs.readdir(directory)).toEqual(['session.jsonl'])
  })

  it('removes the temporary file when the rewrite fails', async () => {
    // A folder where the file should be: the new content cannot be renamed over it.
    const folder = path.join(directory, 'folder')
    await fs.mkdir(folder)
    await fs.writeFile(path.join(folder, 'kept'), '')

    await expect(
      writeSessionLinesAtomically(folder, [{ type: 'session', id: 's' }]),
    ).rejects.toThrow()
    expect((await fs.readdir(directory)).toSorted()).toEqual(['folder', 'session.jsonl'])
  })
})

// `sessionFileState` reads the time as Effect's bigint stat gives it: the nanoseconds truncated to a
// whole millisecond. `Math.floor(stats.mtimeMs)` disagrees about once in 6,000 writes, because a
// float near 1.8e12 ms cannot hold nanoseconds: a time within about 120 ns below a millisecond
// rounds up to the next one.
describe('sessionFileState', () => {
  it('reads the size and the modification time in whole milliseconds', async () => {
    const stats = await fs.stat(file, { bigint: true })

    expect(await sessionFileState(file)).toEqual({
      size: Number(stats.size),
      mtimeMs: Number(stats.mtimeNs / NANOSECONDS_PER_MILLISECOND),
    })
  })

  it('truncates a time just below a millisecond, where the float mtimeMs rounds up', async () => {
    // Bun stores this as …476.999999998 ms: the float reads …477, the truncated time …476.
    await fs.utimes(file, BOUNDARY_SECONDS, BOUNDARY_SECONDS)
    const stats = await fs.stat(file, { bigint: true })

    expect((await sessionFileState(file)).mtimeMs).toBe(
      Number(stats.mtimeNs / NANOSECONDS_PER_MILLISECOND),
    )
  })
})

describe('rekeySessionLines', () => {
  it('renames only the selected entries and follows their references', () => {
    const { lines, sourceIdById } = rekeySessionLines(
      [
        { type: 'session', id: 's' },
        { type: 'message', id: 'a', parentId: null },
        { type: 'message', id: 'b', parentId: 'a' },
        { type: 'label', id: 'c', parentId: 'b', targetId: 'a' },
      ],
      (id) => id === 'a',
    )
    const [newId] = [...sourceIdById.keys()]

    expect(sourceIdById.get(newId ?? '')).toBe('a')
    expect(lines).toEqual([
      { type: 'session', id: 's' },
      { type: 'message', id: newId, parentId: null },
      { type: 'message', id: 'b', parentId: newId },
      { type: 'label', id: 'c', parentId: 'b', targetId: newId },
    ])
  })
})
