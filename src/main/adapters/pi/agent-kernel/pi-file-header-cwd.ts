import { closeSync, openSync, readSync } from 'node:fs'

/** Enough of a Pi file for its header line. */
const HEADER_READ_BYTES = 64 * 1024
/** Header working directories by file; a Pi session's header never changes. */
const headerCwdByFile = new Map<string, string | null>()

function readHeaderCwd(file: string) {
  let descriptor: number | undefined
  try {
    descriptor = openSync(file, 'r')
    const buffer = Buffer.alloc(HEADER_READ_BYTES)
    const bytesRead = readSync(descriptor, buffer, 0, HEADER_READ_BYTES, 0)
    for (const line of buffer.subarray(0, bytesRead).toString('utf8').split('\n')) {
      if (!line.trim()) continue
      const header: unknown = JSON.parse(line)
      if (typeof header !== 'object' || header === null || !('cwd' in header)) return null
      return typeof header.cwd === 'string' ? header.cwd : null
    }
    return null
  } catch {
    // A missing or unreadable file has no folder to offer; the checkout is used.
    return null
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
  }
}

/** The working directory a Session's Pi file records in its header. */
export function piFileCwd(piSessionFile: string | undefined) {
  if (!piSessionFile) return null
  const cached = headerCwdByFile.get(piSessionFile)
  if (cached !== undefined) return cached
  const cwd = readHeaderCwd(piSessionFile)
  if (cwd !== null) headerCwdByFile.set(piSessionFile, cwd)
  return cwd
}
