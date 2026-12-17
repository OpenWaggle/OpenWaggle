import * as Effect from 'effect/Effect'
import { readFileBytes } from '../pi-file-info'

/** Enough of a Pi file for its header line. */
const HEADER_READ_BYTES = 64 * 1024
/** Header working directories by file; a Pi session's header never changes. */
const headerCwdByFile = new Map<string, string | null>()

/** The `cwd` of the first line of `text`, a Pi file's header; null when it has none. */
function headerCwdOf(text: string) {
  try {
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      const header: unknown = JSON.parse(line)
      if (typeof header !== 'object' || header === null || !('cwd' in header)) return null
      return typeof header.cwd === 'string' ? header.cwd : null
    }
    return null
  } catch {
    return null
  }
}

function readHeaderCwd(file: string) {
  return readFileBytes(file, HEADER_READ_BYTES).pipe(
    Effect.map((bytes) => headerCwdOf(new TextDecoder().decode(bytes))),
    // A missing or unreadable file has no folder to offer; the checkout is used.
    Effect.orElseSucceed(() => null),
  )
}

/** The working directory a Session's Pi file records in its header. */
export function piFileCwd(piSessionFile: string | undefined) {
  if (!piSessionFile) return Effect.succeed(null)
  const cached = headerCwdByFile.get(piSessionFile)
  if (cached !== undefined) return Effect.succeed(cached)
  return readHeaderCwd(piSessionFile).pipe(
    Effect.tap((cwd) =>
      Effect.sync(() => {
        if (cwd !== null) headerCwdByFile.set(piSessionFile, cwd)
      }),
    ),
  )
}
