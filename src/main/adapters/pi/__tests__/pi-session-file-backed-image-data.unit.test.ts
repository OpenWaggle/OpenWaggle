import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  clearParsedSessionFileCache,
  type FileEntry,
  loadEntriesFromFileReusingParse,
  SessionManager,
  sessionImageDataStats,
} from '@earendil-works/pi-coding-agent'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/**
 * A tool result that read an image keeps its base64 in the Pi session file for good. Every open
 * parsed all of it again: a 284 MB Session whose images made up 254 MB held 276 MB of Host heap
 * per open manager, and its context after compaction held 6 MB of them. The patched loader that
 * reuses parses leaves the data of an image block in the file and reads it when the block's
 * `data` is read, so a manager holds the transcript without the images nobody asks for.
 */

let directory = ''

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'openwaggle-file-backed-image-'))
  clearParsedSessionFileCache()
})

afterEach(() => {
  clearParsedSessionFileCache()
  rmSync(directory, { recursive: true, force: true })
})

const KIB = 1024
const MIB = KIB * KIB
/** The smallest image data the loader leaves in the file. */
const FILE_BACKED_MIN_BYTES = 8 * KIB
/** The most image data strings read back that the process keeps. */
const LOADED_IMAGE_DATA_MAX_BYTES = 32 * MIB
/** The most bytes of parsed entries the parsed-file cache holds. */
const PARSED_FILE_CACHE_MAX_BYTES = 64 * MIB
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Base64-looking data of `length` characters that differs for each `seed`. */
function imageData(length: number, seed: number) {
  const unit = `${BASE64_ALPHABET.slice(seed % BASE64_ALPHABET.length)}${String(seed)}`
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length)
}

function line(value: unknown) {
  return `${JSON.stringify(value)}\n`
}

function headerLine(version: number) {
  return line({ type: 'session', version, id: 'session-1', timestamp: 't', cwd: '/repo' })
}

function userLine(id: string, parentId: string | null, text: string) {
  return line({
    type: 'message',
    id,
    parentId,
    timestamp: 't',
    message: { role: 'user', content: text, timestamp: 0 },
  })
}

/** A `read` tool result with one text block and one image block per string in `images`. */
function imageResultLine(
  id: string,
  parentId: string | null,
  images: readonly string[],
  text = 'Read image file [image/png]',
) {
  return line({
    type: 'message',
    id,
    parentId,
    timestamp: 't',
    message: {
      role: 'toolResult',
      toolCallId: `call-${id}`,
      toolName: 'read',
      content: [
        { type: 'text', text },
        ...images.map((data) => ({ type: 'image', data, mimeType: 'image/png' })),
      ],
      isError: false,
      timestamp: 0,
    },
  })
}

function sessionFile(...lines: string[]) {
  const file = path.join(directory, 'session.jsonl')
  writeFileSync(file, [headerLine(3), ...lines].join(''))
  return file
}

function imageBlocksOf(entries: readonly FileEntry[]) {
  return entries.flatMap((entry) => {
    if (entry.type !== 'message' || entry.message.role !== 'toolResult') return []
    return entry.message.content.flatMap((block) => (block.type === 'image' ? [block] : []))
  })
}

/** What happened to image data since `before`: bytes left in files, and reads back from them. */
function imageDataSince(before: ReturnType<typeof sessionImageDataStats>) {
  const now = sessionImageDataStats()
  return {
    fileBackedBytes: now.fileBackedBytes - before.fileBackedBytes,
    reads: now.reads - before.reads,
    readBytes: now.readBytes - before.readBytes,
  }
}

describe('image data of a reused Pi session file', () => {
  it('stays in the file until a block is read, and reads the same as a full parse', () => {
    const large = imageData(3 * FILE_BACKED_MIN_BYTES, 1)
    const second = imageData(FILE_BACKED_MIN_BYTES, 2)
    const small = imageData(FILE_BACKED_MIN_BYTES - 1, 3)
    const file = sessionFile(
      userLine('a', null, 'look at these'),
      imageResultLine('b', 'a', [large, small, second]),
    )
    const before = sessionImageDataStats()

    const entries = loadEntriesFromFileReusingParse(file)

    // The two blocks at the bound or over it are left in the file; the small one is parsed.
    expect(imageDataSince(before)).toEqual({
      fileBackedBytes: large.length + second.length,
      reads: 0,
      readBytes: 0,
    })
    expect(imageBlocksOf(entries).map((block) => block.data)).toEqual([large, small, second])
    expect(imageDataSince(before).reads).toBe(2)
    // Serialized, each entry is the line Pi wrote.
    expect(entries.map(line).join('')).toBe(readFileSync(file, 'utf8'))
    // Without the header, they are the entries a manager that parses the file whole holds.
    expect(entries.slice(1)).toEqual(SessionManager.open(file, undefined, '/repo').getEntries())
  })

  it('reads data by its byte offset, after text of several bytes a character and across read buffers', () => {
    // Longer than the loader's 1 MiB read buffer, so the line arrives in pieces.
    const acrossBuffers = imageData(MIB + FILE_BACKED_MIN_BYTES, 4)
    const afterIt = imageData(FILE_BACKED_MIN_BYTES, 5)
    const file = sessionFile(
      userLine('a', null, 'señal € 😀'),
      imageResultLine('b', 'a', [acrossBuffers, afterIt], 'captura “añadida” 😀'),
      imageResultLine('c', 'b', [afterIt]),
    )

    const blocks = imageBlocksOf(loadEntriesFromFileReusingParse(file))

    expect(blocks.map((block) => block.data)).toEqual([acrossBuffers, afterIt, afterIt])
  })

  it('reads the images of entries appended after the kept parse from where they were appended', () => {
    const first = imageData(FILE_BACKED_MIN_BYTES, 6)
    const appended = imageData(2 * FILE_BACKED_MIN_BYTES, 7)
    const file = sessionFile(imageResultLine('a', null, [first]))
    const kept = loadEntriesFromFileReusingParse(file)
    appendFileSync(file, imageResultLine('b', 'a', [appended]))
    const before = sessionImageDataStats()

    const entries = loadEntriesFromFileReusingParse(file)

    expect(entries[1]).toBe(kept[1])
    expect(imageDataSince(before).fileBackedBytes).toBe(appended.length)
    expect(imageBlocksOf(entries).map((block) => block.data)).toEqual([first, appended])
  })

  it('gives a manager the same context as a full open', () => {
    const data = imageData(2 * FILE_BACKED_MIN_BYTES, 8)
    const file = sessionFile(userLine('a', null, 'read it'), imageResultLine('b', 'a', [data]))

    const reused = SessionManager.open(file, undefined, '/repo', { reuseParsedFile: true })
    const full = SessionManager.open(file, undefined, '/repo')

    expect(reused.buildSessionContext()).toEqual(full.buildSessionContext())
    expect(structuredClone(reused.getEntries())).toEqual(full.getEntries())
  })

  it('keeps a parse of a file over the cache bound when its images are what puts it over', () => {
    // Regression: the 284 MB Session was parsed whole on every open, since its file was over
    // the 64 MiB bound, though the parse held 22 MB once the images stayed in the file.
    const images = Array.from({ length: 5 }, (_, index) => imageData(14 * MIB, 10 + index))
    const file = sessionFile(
      ...images.map((data, index) =>
        imageResultLine(`m${String(index)}`, index === 0 ? null : `m${String(index - 1)}`, [data]),
      ),
    )
    expect(images.length * 14 * MIB).toBeGreaterThan(PARSED_FILE_CACHE_MAX_BYTES)
    const first = loadEntriesFromFileReusingParse(file)
    appendFileSync(file, userLine('z', 'm4', 'next'))

    const second = loadEntriesFromFileReusingParse(file)

    // The earlier entries are the kept parse, not parsed again from the file.
    expect(second[1]).toBe(first[1])
    expect(second).toHaveLength(first.length + 1)
    // Read back, at most 32 MiB of the 70 MiB stay in memory.
    const lengths = imageBlocksOf(second).map((block) => block.data.length)
    expect(lengths).toEqual(images.map((data) => data.length))
    expect(sessionImageDataStats().loadedBytes).toBeLessThanOrEqual(LOADED_IMAGE_DATA_MAX_BYTES)
    expect(sessionImageDataStats().loadedBytes).toBeGreaterThan(0)
    clearParsedSessionFileCache()
    expect(sessionImageDataStats().loadedBytes).toBe(0)
  })

  it.each([
    {
      name: 'a long data string of an entry that is no image block',
      entry: {
        type: 'custom',
        id: 'b',
        parentId: 'a',
        timestamp: 't',
        customType: 'codemode-store',
        data: imageData(2 * FILE_BACKED_MIN_BYTES, 20),
      },
    },
    {
      name: 'image data that JSON had to escape',
      entry: {
        type: 'message',
        id: 'b',
        parentId: 'a',
        timestamp: 't',
        message: {
          role: 'toolResult',
          toolCallId: 'call-b',
          toolName: 'read',
          content: [
            {
              type: 'image',
              data: `line\nbreak"${imageData(2 * FILE_BACKED_MIN_BYTES, 21)}`,
              mimeType: 'image/png',
            },
          ],
          isError: false,
          timestamp: 0,
        },
      },
    },
    {
      name: 'a data string nested in an image block that is not its data',
      entry: {
        type: 'custom',
        id: 'b',
        parentId: 'a',
        timestamp: 't',
        customType: 'nested',
        data: {
          type: 'image',
          details: { data: imageData(2 * FILE_BACKED_MIN_BYTES, 22) },
          mimeType: 'image/png',
        },
      },
    },
  ])('parses $name whole', ({ entry }) => {
    const file = sessionFile(userLine('a', null, 'first'), line(entry))
    const before = sessionImageDataStats()

    const entries = loadEntriesFromFileReusingParse(file)

    expect(imageDataSince(before).fileBackedBytes).toBe(0)
    expect(entries[2]).toEqual(entry)
  })

  it('parses a file in an older format whole, since Pi rewrites it on load', () => {
    const data = imageData(2 * FILE_BACKED_MIN_BYTES, 30)
    const file = path.join(directory, 'older.jsonl')
    writeFileSync(file, [headerLine(2), imageResultLine('a', null, [data])].join(''))
    const before = sessionImageDataStats()

    const manager = SessionManager.open(file, undefined, '/repo', { reuseParsedFile: true })

    expect(imageDataSince(before).fileBackedBytes).toBe(0)
    expect(imageBlocksOf(manager.getEntries()).map((block) => block.data)).toEqual([data])
    // The migrated file Pi wrote still holds the image.
    expect(readFileSync(file, 'utf8')).toContain(data)
  })

  it('refuses to read data from a file that was replaced under the parse', () => {
    const data = imageData(2 * FILE_BACKED_MIN_BYTES, 40)
    const file = sessionFile(imageResultLine('a', null, [data]))
    const blocks = imageBlocksOf(loadEntriesFromFileReusingParse(file))
    writeFileSync(file, [headerLine(3), userLine('x', null, 'y'.repeat(4 * data.length))].join(''))

    expect(() => blocks[0]?.data).toThrow(/no longer holds the image data/)
  })

  it('copies the strings into a branched session, which outlives the file it came from', () => {
    const data = imageData(2 * FILE_BACKED_MIN_BYTES, 50)
    const file = sessionFile(userLine('a', null, 'read it'), imageResultLine('b', 'a', [data]))
    const source = loadEntriesFromFileReusingParse(file)
    const manager = SessionManager.open(file, path.join(directory, 'forks'), '/repo', {
      reuseParsedFile: true,
    })
    const before = sessionImageDataStats()

    const branched = manager.createBranchedSession('b')
    rmSync(file)

    expect(branched).toBeDefined()
    expect(readFileSync(branched ?? '', 'utf8')).toContain(data)
    expect(imageBlocksOf(manager.getEntries()).map((block) => block.data)).toEqual([data])
    // Reading the branch's copy never went back to the source file; the kept parse still would.
    expect(imageDataSince(before).reads).toBe(1)
    clearParsedSessionFileCache()
    expect(() => imageBlocksOf(source)[0]?.data).toThrow()
  })

  it('takes a new string assigned to a block as its data', () => {
    const file = sessionFile(imageResultLine('a', null, [imageData(FILE_BACKED_MIN_BYTES, 60)]))
    const [block] = imageBlocksOf(loadEntriesFromFileReusingParse(file))
    if (!block) throw new Error('The image block was not loaded.')

    block.data = 'replaced'

    expect(block.data).toBe('replaced')
    expect(JSON.stringify(block)).toBe('{"type":"image","data":"replaced","mimeType":"image/png"}')
  })
})
