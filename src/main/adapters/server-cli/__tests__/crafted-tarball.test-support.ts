import fs from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

/*
 * Writes a gzipped ustar archive entry by entry, so a test can hold what `tar` itself would refuse
 * to create: absolute names, `..` components, and links that leave the root.
 */

const BLOCK = 512
const END_BLOCKS = 2
const OCTAL = 8
const FIELDS = {
  name: [0, 100],
  mode: [100, 8],
  uid: [108, 8],
  gid: [116, 8],
  size: [124, 12],
  mtime: [136, 12],
  checksum: [148, 8],
  type: [156, 1],
  linkName: [157, 100],
  magic: [257, 6],
  version: [263, 2],
} as const
const TYPE_FLAGS = { file: '0', hardlink: '1', symlink: '2', directory: '5', fifo: '6' } as const
const FILE_MODE = 0o644
const DIRECTORY_MODE = 0o755
const CHECKSUM_DIGITS = 6
const CHECKSUM_SPACE = 0x20

export interface CraftedEntry {
  readonly name: string
  readonly type: keyof typeof TYPE_FLAGS
  readonly linkName?: string
  readonly content?: string
  readonly mode?: number
}

function writeField(header: Buffer, field: keyof typeof FIELDS, value: string) {
  const [offset, length] = FIELDS[field]
  header.write(value.slice(0, length), offset, 'latin1')
}

function octal(value: number, length: number) {
  return `${value.toString(OCTAL).padStart(length - 1, '0')}\0`
}

function header(entry: CraftedEntry, size: number) {
  const block = Buffer.alloc(BLOCK)
  const mode = entry.mode ?? (entry.type === 'directory' ? DIRECTORY_MODE : FILE_MODE)
  writeField(block, 'name', entry.name)
  writeField(block, 'mode', octal(mode, FIELDS.mode[1]))
  writeField(block, 'uid', octal(0, FIELDS.uid[1]))
  writeField(block, 'gid', octal(0, FIELDS.gid[1]))
  writeField(block, 'size', octal(size, FIELDS.size[1]))
  writeField(block, 'mtime', octal(0, FIELDS.mtime[1]))
  writeField(block, 'type', TYPE_FLAGS[entry.type])
  writeField(block, 'linkName', entry.linkName ?? '')
  writeField(block, 'magic', 'ustar\0')
  writeField(block, 'version', '00')
  const [checksumOffset, checksumLength] = FIELDS.checksum
  block.fill(CHECKSUM_SPACE, checksumOffset, checksumOffset + checksumLength)
  const sum = block.reduce((total, byte) => total + byte, 0)
  writeField(block, 'checksum', `${sum.toString(OCTAL).padStart(CHECKSUM_DIGITS, '0')}\0 `)
  return block
}

/** Writes the entries as `<directory>/<fileName>` and returns its path. */
export async function writeCraftedTarball(
  directory: string,
  fileName: string,
  entries: readonly CraftedEntry[],
) {
  const blocks: Buffer[] = []
  for (const entry of entries) {
    const content = Buffer.from(entry.type === 'file' ? (entry.content ?? '') : '', 'utf8')
    blocks.push(header(entry, content.length))
    if (content.length > 0) {
      const padded = Buffer.alloc(Math.ceil(content.length / BLOCK) * BLOCK)
      content.copy(padded)
      blocks.push(padded)
    }
  }
  blocks.push(Buffer.alloc(BLOCK * END_BLOCKS))
  const tarballPath = path.join(directory, fileName)
  await fs.writeFile(tarballPath, gzipSync(Buffer.concat(blocks)))
  return tarballPath
}
