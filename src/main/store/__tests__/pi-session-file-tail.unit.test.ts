import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  piSessionFileContentHasTail,
  piSessionFileStillHasTail,
  piSessionFileTailOf,
  readPiSessionFileTail,
} from '../pi-session-file-tail'

let root = ''
let file = ''

const HEADER = JSON.stringify({ type: 'session', version: 3, id: 'session', cwd: '/tmp/x' })
const entry = (id: string, text = id) =>
  JSON.stringify({ type: 'message', id, parentId: null, message: { role: 'user', text } })

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-pi-file-tail-'))
  file = path.join(root, 'session.jsonl')
  writeFileSync(file, `${[HEADER, entry('a'), entry('b')].join('\n')}\n`)
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('a Pi file tail', () => {
  it('ends at the last complete entry', async () => {
    const tail = await readPiSessionFileTail(file)
    expect(tail).toMatchObject({ offset: readFileSync(file).length, lastEntryId: 'b' })
    expect(piSessionFileTailOf(readFileSync(file))).toEqual(tail)
  })

  it('is not taken from a file that ends in a partial line or only a header', async () => {
    appendFileSync(file, '{"type":"message","id":"c"')
    expect(await readPiSessionFileTail(file)).toBeNull()
    writeFileSync(file, `${HEADER}\n`)
    expect(await readPiSessionFileTail(file)).toBeNull()
  })

  it('is still there after appends', async () => {
    const tail = await readPiSessionFileTail(file)
    if (!tail) throw new Error('no tail')
    appendFileSync(file, `${entry('c')}\n`)
    expect(await piSessionFileStillHasTail(file, tail)).toBe(true)
    expect(piSessionFileContentHasTail(readFileSync(file), tail)).toBe(true)
  })

  it('is gone after the file shrank, its header changed, or its last entry was rewritten', async () => {
    const tail = await readPiSessionFileTail(file)
    if (!tail) throw new Error('no tail')
    writeFileSync(file, `${[HEADER, entry('a')].join('\n')}\n`)
    expect(await piSessionFileStillHasTail(file, tail)).toBe(false)

    writeFileSync(file, `${[HEADER.replace('3', '4'), entry('a'), entry('b')].join('\n')}\n`)
    expect(await piSessionFileStillHasTail(file, tail)).toBe(false)

    // Same length, same id, other content: the rewritten line's bytes differ.
    writeFileSync(file, `${[HEADER, entry('a'), entry('b', 'x')].join('\n')}\n`)
    expect(await piSessionFileStillHasTail(file, tail)).toBe(false)
    expect(piSessionFileContentHasTail(readFileSync(file), tail)).toBe(false)
  })

  it('is read the same from a file larger than one backward read, and with a longer last line', async () => {
    const entries = Array.from({ length: 400 }, (_, index) => entry(`e${index}`, 'x'.repeat(300)))
    writeFileSync(file, `${[HEADER, ...entries].join('\n')}\n`)
    const tail = await readPiSessionFileTail(file)
    expect(tail).toEqual(piSessionFileTailOf(readFileSync(file)))
    expect(tail).toMatchObject({ lastEntryId: 'e399' })
    if (!tail) throw new Error('no tail')
    expect(await piSessionFileStillHasTail(file, tail)).toBe(true)

    appendFileSync(file, `${entry('long', 'y'.repeat(100_000))}\n`)
    const longTail = await readPiSessionFileTail(file)
    expect(longTail).toEqual(piSessionFileTailOf(readFileSync(file)))
    expect(longTail).toMatchObject({ lastEntryId: 'long' })
    if (!longTail) throw new Error('no tail')
    expect(await piSessionFileStillHasTail(file, longTail)).toBe(true)
  })
})
