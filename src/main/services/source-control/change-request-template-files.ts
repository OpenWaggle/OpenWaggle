import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { realPathAsStored } from '../../adapters/filesystem/real-path-as-stored'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'

/** Hard upper bound on a file we will read into memory before truncating (1 MiB). */
const MAX_READABLE_FILE_BYTES = 1_024 * 1_024

export interface ContainedFileContent {
  /** Repository-relative POSIX path as stored on disk. */
  readonly path: string
  /** Canonical real path on disk, used to deduplicate case-insensitive matches. */
  readonly realPath: string
  /** Trimmed UTF-8 text bounded to `maxBytes`. */
  readonly text: string
}

/**
 * Checks whether `candidateReal` is strictly contained within `rootReal` (never equal to root and
 * never escaping via `..` or symlinks).
 */
export function isStrictlyInsideRoot(rootReal: string, candidateReal: string) {
  const path = platformPath()
  const relative = path.relative(rootReal, candidateReal)
  if (relative.length === 0 || path.isAbsolute(relative)) return false
  const firstSegment = relative.split(path.sep)[0]
  return firstSegment !== '..'
}

/** Resolves `repositoryRoot` to its canonical stored directory path, or null when missing. */
export async function resolveContainedRepositoryRoot(repositoryRoot: string) {
  const resolved = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const real = yield* realPathAsStored(repositoryRoot)
      const info = yield* fs.stat(real)
      return info.type === 'Directory' ? real : null
    }).pipe(Effect.catch(() => Effect.succeed(null))),
  )
  return resolved
}

/** Converts a contained absolute path to a repository-relative POSIX path. */
function toRepoPosixPath(rootReal: string, candidatePath: string) {
  const path = platformPath()
  return path.relative(rootReal, candidatePath).split(path.sep).join('/')
}

/**
 * Resolves a single directory child by case-insensitive name without escaping `rootReal`.
 * Exact-case matches win over case-folded matches when both exist on a case-sensitive filesystem.
 */
export async function findContainedChild(
  rootReal: string,
  parentReal: string,
  expectedNames: readonly string[],
) {
  const entries = await listContainedDirectory(rootReal, parentReal)
  if (entries.length === 0) return null
  const entrySet = new Set(entries)
  for (const name of expectedNames) {
    if (entrySet.has(name)) return name
  }
  const lowered = new Map<string, string>()
  for (const entry of entries) {
    const key = entry.toLowerCase()
    if (!lowered.has(key)) lowered.set(key, entry)
  }
  for (const name of expectedNames) {
    const matched = lowered.get(name.toLowerCase())
    if (matched !== undefined) return matched
  }
  return null
}

const EMPTY_ENTRIES: readonly string[] = []

/**
 * Lists direct entry names of `directoryPath` only when `directoryPath` resolves to `rootReal` or
 * a directory strictly inside `rootReal`.
 */
export async function listContainedDirectory(rootReal: string, directoryPath: string) {
  const entries = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const realDir = yield* realPathAsStored(directoryPath)
      if (realDir !== rootReal && !isStrictlyInsideRoot(rootReal, realDir)) {
        return EMPTY_ENTRIES
      }
      const info = yield* fs.stat(realDir)
      if (info.type !== 'Directory') return EMPTY_ENTRIES
      const names: readonly string[] = yield* fs.readDirectory(realDir)
      return names
    }).pipe(Effect.catch(() => Effect.succeed(EMPTY_ENTRIES))),
  )
  return entries
}

/**
 * Resolves a subdirectory path segment-by-segment (case-insensitively) while enforcing strict
 * containment inside `rootReal` at every step.
 */
export async function resolveContainedSubdirectory(rootReal: string, segments: readonly string[]) {
  const path = platformPath()
  let current = rootReal
  for (const segment of segments) {
    const child = await findContainedChild(rootReal, current, [segment])
    if (child === null) return null
    const next = path.join(current, child)
    const realNext = await runPlatformEffect(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const real = yield* realPathAsStored(next)
        if (!isStrictlyInsideRoot(rootReal, real)) return null
        const info = yield* fs.stat(real)
        return info.type === 'Directory' ? real : null
      }).pipe(Effect.catch(() => Effect.succeed(null))),
    )
    if (realNext === null) return null
    current = realNext
  }
  return current
}

const CONTINUATION_MASK = 0xc0
const CONTINUATION_BITS = 0x80
const LINE_FEED = 0x0a
/** A line break is taken only when it keeps this share of the limit. */
const MIN_KEPT_SHARE = 0.5

/**
 * Decodes `bytes` to UTF-8, bounding the resulting UTF-8 byte length to `maxBytes`. A longer text
 * is cut at the last line break before the limit when that keeps at least half of it (otherwise
 * at the last whole character), and gets no marker and no notice: a template body goes into the
 * request as written, so it must not carry one.
 */
function decodeBoundedUtf8(bytes: Uint8Array, maxBytes: number) {
  const decoder = new TextDecoder('utf-8', { fatal: false })
  if (bytes.byteLength <= maxBytes) {
    return decoder.decode(bytes).trim()
  }
  let cut = maxBytes
  // Back off UTF-8 continuation bytes (10xxxxxx) so we never split a multibyte sequence.
  while (cut > 0 && ((bytes[cut] ?? 0) & CONTINUATION_MASK) === CONTINUATION_BITS) {
    cut -= 1
  }
  // A line break never occurs inside a multibyte sequence. A cut that already ends a line keeps it,
  // and a line break is taken only when it keeps at least half the limit.
  const lineBreak = bytes.subarray(0, cut).lastIndexOf(LINE_FEED)
  if (bytes[cut] !== LINE_FEED && lineBreak >= maxBytes * MIN_KEPT_SHARE) cut = lineBreak
  return decoder.decode(bytes.subarray(0, cut)).trim()
}

/**
 * Reads a regular file inside `rootReal` with realpath containment verification (rejecting symlink
 * escapes and non-regular files) and a strict byte limit.
 */
export async function readContainedTextFile(
  rootReal: string,
  candidatePath: string,
  maxBytes: number,
) {
  const result = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const realFile = yield* realPathAsStored(candidatePath)
      if (!isStrictlyInsideRoot(rootReal, realFile)) return null
      const info = yield* fs.stat(realFile)
      if (info.type !== 'File') return null
      if (Number(info.size) > MAX_READABLE_FILE_BYTES) return null
      const bytes = yield* fs.readFile(realFile)
      const text = decodeBoundedUtf8(bytes, maxBytes)
      if (text.length === 0) return null
      const content: ContainedFileContent = {
        path: toRepoPosixPath(rootReal, candidatePath),
        realPath: realFile,
        text,
      }
      return content
    }).pipe(Effect.catch(() => Effect.succeed(null))),
  )
  return result
}
