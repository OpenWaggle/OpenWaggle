import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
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

/** The whole milliseconds the float `mtimeMs` and the truncated nanoseconds give for one stat. */
function millisecondReadings(stats: { mtimeMs: number }, bigintStats: { mtimeNs: bigint }) {
  return {
    floored: Math.floor(stats.mtimeMs),
    truncated: Number(bigintStats.mtimeNs / NANOSECONDS_PER_MILLISECOND),
  }
}

/**
 * Whether this runtime stores {@link BOUNDARY_SECONDS} so the two readings disagree. Bun keeps the
 * nanoseconds of the float it was given; Node keeps only microseconds, so its time is on a whole
 * microsecond and the float holds it.
 */
function boundaryTimeSplitsReadings() {
  const probeDirectory = mkdtempSync(path.join(os.tmpdir(), 'ow-mtime-probe-'))
  try {
    const probe = path.join(probeDirectory, 'probe')
    writeFileSync(probe, '')
    utimesSync(probe, BOUNDARY_SECONDS, BOUNDARY_SECONDS)
    const { floored, truncated } = millisecondReadings(
      statSync(probe),
      statSync(probe, { bigint: true }),
    )
    return floored !== truncated
  } finally {
    rmSync(probeDirectory, { recursive: true, force: true })
  }
}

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

  // Bun is where the case below runs: if a Bun upgrade stopped storing the boundary time with its
  // nanoseconds, that case would skip silently, so this one fails instead.
  it.runIf(process.versions.bun !== undefined)(
    'stores the boundary time so the two readings disagree, on Bun',
    () => {
      expect(boundaryTimeSplitsReadings()).toBe(true)
    },
  )

  // Runs where the runtime can store a time the two readings disagree on: Bun stores this one as
  // …476.999999998 ms, which the float reads as …477 and truncation as …476. Node stores whole
  // microseconds, so there the readings always agree and the case would prove nothing.
  it.skipIf(!boundaryTimeSplitsReadings())(
    'truncates a time just below a millisecond, where the float mtimeMs rounds up',
    async () => {
      await fs.utimes(file, BOUNDARY_SECONDS, BOUNDARY_SECONDS)
      const { floored, truncated } = millisecondReadings(
        await fs.stat(file),
        await fs.stat(file, { bigint: true }),
      )

      expect(floored).not.toBe(truncated)
      expect((await sessionFileState(file)).mtimeMs).toBe(truncated)
    },
  )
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
