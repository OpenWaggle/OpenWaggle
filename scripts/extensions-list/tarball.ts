/**
 * Reads one file out of an npm package tarball (a gzipped tar) with Node built-ins only: the
 * list job needs only `openwaggle.extension.json`, so it needs no tar library.
 *
 * It understands the tar npm writes (ustar, with `prefix` for long paths) and the two long-name
 * extensions other packers use: a pax `path` record (`x`) and a GNU long name (`L`).
 */
import { gunzipSync } from 'node:zlib'

const BLOCK_SIZE = 512
const NAME_FIELD = { start: 0, end: 100 }
const SIZE_FIELD = { start: 124, end: 136 }
const TYPE_OFFSET = 156
const MAGIC_FIELD = { start: 257, end: 262 }
const PREFIX_FIELD = { start: 345, end: 500 }
const OCTAL = 8
const USTAR_MAGIC = 'ustar'
const PAX_HEADER = 'x'
const GNU_LONG_NAME = 'L'
const REGULAR_FILE_TYPES: ReadonlySet<string> = new Set(['0', '\0', ''])
const PAX_PATH_RECORD = /^\d+ path=(?<path>.*)$/u
const NUL_TAIL = /\0.*$/su
/** `package/openwaggle.extension.json`: the folder npm packs into, then the file. */
const PACKAGE_FILE_DEPTH = 2

/** How much a tarball may unpack to: far above any extension, far below the job's memory. */
export const MAX_UNPACKED_TARBALL_BYTES = 256 * 1024 * 1024

function field(block: Uint8Array, range: { start: number; end: number }) {
  return Buffer.from(block.subarray(range.start, range.end)).toString('utf8').replace(NUL_TAIL, '')
}

function entrySize(block: Uint8Array) {
  const text = field(block, SIZE_FIELD).trim()
  const size = text === '' ? 0 : Number.parseInt(text, OCTAL)
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('the tarball has a corrupt header')
  return size
}

function isEndBlock(block: Uint8Array) {
  return block.every((byte) => byte === 0)
}

function headerPath(block: Uint8Array) {
  const name = field(block, NAME_FIELD)
  if (field(block, MAGIC_FIELD) !== USTAR_MAGIC) return name
  const prefix = field(block, PREFIX_FIELD)
  return prefix === '' ? name : `${prefix}/${name}`
}

function paxPath(data: Uint8Array) {
  for (const record of Buffer.from(data).toString('utf8').split('\n')) {
    const path = PAX_PATH_RECORD.exec(record)?.groups?.path
    if (path !== undefined) return path
  }
  return undefined
}

function paddedSize(size: number) {
  return Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE
}

/** The regular files of an unpacked tar, in order, with their paths. */
function* tarEntries(tar: Uint8Array) {
  let offset = 0
  let longPath: string | undefined
  while (offset + BLOCK_SIZE <= tar.byteLength) {
    const header = tar.subarray(offset, offset + BLOCK_SIZE)
    if (isEndBlock(header)) return
    const size = entrySize(header)
    const dataStart = offset + BLOCK_SIZE
    if (dataStart + size > tar.byteLength) throw new Error('the tarball is truncated')
    const data = tar.subarray(dataStart, dataStart + size)
    offset = dataStart + paddedSize(size)
    const type = String.fromCharCode(header[TYPE_OFFSET] ?? 0)
    if (type === PAX_HEADER) {
      longPath = paxPath(data) ?? longPath
      continue
    }
    if (type === GNU_LONG_NAME) {
      longPath = Buffer.from(data).toString('utf8').replace(NUL_TAIL, '')
      continue
    }
    const path = longPath ?? headerPath(header)
    longPath = undefined
    if (REGULAR_FILE_TYPES.has(type)) yield { path, data }
  }
}

/** A path without a leading `./`, split into its parts. */
function pathParts(path: string) {
  return path.replace(/^\.\//u, '').split('/').filter(Boolean)
}

/**
 * The contents of `fileName` at the top of the package: npm packs every file under one folder,
 * `package/` by convention, so it is the second part of the path. `undefined` when the tarball
 * has no such file. Throws for a tarball that is not gzip or tar, or unpacks to too much.
 */
export function readPackageFile(gzipped: Uint8Array, fileName: string, maxFileBytes: number) {
  let tar: Uint8Array
  try {
    tar = gunzipSync(gzipped, { maxOutputLength: MAX_UNPACKED_TARBALL_BYTES })
  } catch (error) {
    const reason = error instanceof RangeError ? 'unpacks to too much' : 'is not gzip'
    throw new Error(`the tarball ${reason}`, { cause: error })
  }
  for (const entry of tarEntries(tar)) {
    const parts = pathParts(entry.path)
    if (parts.length !== PACKAGE_FILE_DEPTH || parts[1] !== fileName) continue
    if (entry.data.byteLength > maxFileBytes) {
      throw new Error(`${fileName} is larger than ${String(maxFileBytes)} bytes`)
    }
    return Buffer.from(entry.data).toString('utf8')
  }
  return undefined
}
