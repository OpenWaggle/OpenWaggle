import { openGuardedFile } from '../protected-files/protected-files'

export type BoundedFileRead =
  | { readonly kind: 'file'; readonly content: Buffer }
  | { readonly kind: 'not-file' }
  | { readonly kind: 'oversized' }

/**
 * Reads a file of at most `maxBytes` bytes. The size check and the read use one file descriptor,
 * and the read stops after `maxBytes + 1` bytes, so a file that is swapped or grows after the
 * check can never be read beyond the bound. The file is opened without blocking, so a FIFO cannot
 * hang the read, and without following a link in its last part (`openGuardedFile`): callers pass
 * the path a package file resolved to, so a link swapped in there afterwards is refused (ELOOP).
 */
export async function readBoundedFile(filePath: string, maxBytes: number) {
  const handle = await openGuardedFile(filePath)
  try {
    const status = await handle.status()
    if (status.kind !== 'file') return { kind: 'not-file' } satisfies BoundedFileRead
    if (status.size > maxBytes) return { kind: 'oversized' } satisfies BoundedFileRead

    const buffer = Buffer.alloc(maxBytes + 1)
    let length = 0
    while (length < buffer.length) {
      const bytesRead = await handle.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    return (
      length > maxBytes
        ? { kind: 'oversized' }
        : { kind: 'file', content: buffer.subarray(0, length) }
    ) satisfies BoundedFileRead
  } finally {
    await handle.close()
  }
}
