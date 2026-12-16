import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { ownedBy } from './platform-file-results'
import {
  removeStaleEvidenceDirectory,
  SESSION_EVIDENCE_DIRECTORY_NAME,
} from './session-evidence-directory'
import {
  markSessionScratchNamespace,
  removeUnretainedScratchDirectory,
  SCRATCH_NAMESPACE_OWNER_FILE,
  SCRATCH_NAMESPACE_OWNER_TERMINATOR,
  scratchDirectoryInUse,
  sessionScratchDirectoryPath,
  sessionScratchRoot,
} from './session-scratch-directory'
import { fileModifiedMs, isNotFound } from '../platform/platform-file-errors'

const HOUR_MS = 60 * 60 * 1000
/** A directory this young may belong to a Session created after the sweep read the catalog. */
const SWEEP_MINIMUM_AGE_MS = HOUR_MS
/** An unmarked namespace of another profile untouched this long belongs to one that is gone. */
const ABANDONED_NAMESPACE_AGE_MS = 7 * 24 * HOUR_MS
/** Scratch directories read and removed at once by a sweep. */
const SWEEP_CONCURRENCY = 8

function isOwnedPrivateDirectory(directory: string) {
  return FileSystem.FileSystem.use((fs) => fs.lstat(directory)).pipe(
    Effect.map((stats) => stats.type === 'Directory' && ownedBy(stats, process.getuid?.())),
  )
}

/** `isOwnedPrivateDirectory`, with any failure to tell read as not one. */
function isOwnedPrivateDirectoryOrNot(directory: string) {
  return isOwnedPrivateDirectory(directory).pipe(Effect.orElseSucceed(() => false))
}

function newestModification(directory: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    let newest = fileModifiedMs(yield* fs.lstat(directory))
    for (const name of yield* fs.readDirectory(directory)) {
      const child = yield* fs.lstat(path.join(directory, name)).pipe(Effect.option)
      if (Option.isSome(child)) newest = Math.max(newest, fileModifiedMs(child.value))
    }
    return newest
  })
}

/** Removes `directory` and everything in it; answers whether it is gone. */
function removedWhole(directory: string) {
  return FileSystem.FileSystem.use((fs) =>
    fs.remove(directory, { recursive: true, force: true }),
  ).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )
}

/**
 * Whether another profile's namespace can go. A marked namespace goes once the user-data directory
 * it names is gone, such as a throwaway `bun run dev:debug` profile, and never while that profile
 * exists: its own Host sweeps its Sessions. An unmarked one goes once nothing touched it for a week.
 */
function namespaceAbandoned(namespace: string, now: number) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const marker = yield* fs
      .readFileString(path.join(namespace, SCRATCH_NAMESPACE_OWNER_FILE), 'utf8')
      .pipe(Effect.orElseSucceed(() => undefined))
    // An empty, partial, or relative marker says nothing about the profile: treat it as unmarked.
    const recorded = marker?.endsWith(SCRATCH_NAMESPACE_OWNER_TERMINATOR)
      ? marker.slice(0, -SCRATCH_NAMESPACE_OWNER_TERMINATOR.length)
      : undefined
    const owner = recorded && path.isAbsolute(recorded) ? recorded : undefined
    const newest = yield* newestModification(namespace).pipe(Effect.orElseSucceed(() => now))
    if (owner === undefined) return now - newest >= ABANDONED_NAMESPACE_AGE_MS
    if (now - newest < SWEEP_MINIMUM_AGE_MS) return false
    return yield* fs.stat(owner).pipe(
      Effect.as(false),
      Effect.catch((error) => Effect.succeed(isNotFound(error))),
    )
  })
}

function sweepAbandonedNamespaces(root: string, now: number) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const userDirectory = path.dirname(root)
    const ownNamespace = path.basename(root)
    let removed = 0
    for (const name of yield* fs.readDirectory(userDirectory)) {
      if (name === ownNamespace) continue
      const namespace = path.join(userDirectory, name)
      if (!(yield* isOwnedPrivateDirectoryOrNot(namespace))) continue
      if (!(yield* namespaceAbandoned(namespace, now))) continue
      if (yield* removedWhole(namespace)) removed += 1
    }
    return removed
  })
}

/**
 * Remove Sessions' evidence directories that nothing has written to for a week. They outlive
 * archiving on purpose, so a Queen can show an archived Worker's screenshots, but not forever.
 */
function pruneStaleEvidence(root: string, now: number) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const evidenceRoot = path.join(root, SESSION_EVIDENCE_DIRECTORY_NAME)
    if (!(yield* isOwnedPrivateDirectoryOrNot(evidenceRoot))) return 0
    let removed = 0
    for (const name of yield* fs.readDirectory(evidenceRoot)) {
      const directory = path.join(evidenceRoot, name)
      if (!(yield* isOwnedPrivateDirectoryOrNot(directory))) continue
      const newest = yield* newestModification(directory).pipe(Effect.orElseSucceed(() => now))
      if (now - newest < ABANDONED_NAMESPACE_AGE_MS) continue
      // A Session idle for a week may have just started a Run that is about to write evidence.
      const gone = yield* Effect.promise(() =>
        removeStaleEvidenceDirectory(directory, () => scratchDirectoryInUse(path.join(root, name))),
      )
      if (gone) removed += 1
    }
    return removed
  })
}

/**
 * Remove scratch directories whose Session is gone or archived. Archive and delete remove the
 * directory while the Host runs; this catches Sessions deleted while it was down or left behind by
 * a failed removal. Directories in use by a Run, or too young to rule out a new Session, are kept.
 * Other profiles' namespaces are removed only once their profile is gone. Returns the number of
 * directories removed.
 */
export async function sweepSessionScratchDirectories(
  liveSessionIds: Iterable<string>,
  root = sessionScratchRoot(),
  now = Date.now(),
) {
  const live = new Set(
    Array.from(liveSessionIds, (sessionId) =>
      platformPath().basename(sessionScratchDirectoryPath(sessionId, root)),
    ),
  )
  // Mark this Host's namespace so other profiles' Hosts keep it while this profile exists.
  await markSessionScratchNamespace(root).catch(() => undefined)
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const entries = yield* Effect.gen(function* () {
        if (!(yield* isOwnedPrivateDirectory(path.dirname(root)))) return null
        return (yield* isOwnedPrivateDirectoryOrNot(root)) ? yield* fs.readDirectory(root) : []
      }).pipe(
        Effect.catch((error) => (isNotFound(error) ? Effect.succeed(null) : Effect.fail(error))),
      )
      if (entries === null) return 0
      // Evidence outlives archiving; it is pruned on its own schedule below.
      const candidates = entries.filter(
        (name) => !live.has(name) && name !== SESSION_EVIDENCE_DIRECTORY_NAME,
      )
      const swept = yield* Effect.forEach(
        candidates,
        (name) =>
          Effect.gen(function* () {
            const directory = path.join(root, name)
            const stats = yield* fs.lstat(directory).pipe(Effect.option)
            if (Option.isNone(stats) || stats.value.type !== 'Directory') return false
            if (now - fileModifiedMs(stats.value) < SWEEP_MINIMUM_AGE_MS) return false
            // Retention is checked after the read above, right before removing. One directory
            // that cannot be removed (a read-only file a tool left) does not stop the sweep.
            return yield* Effect.promise(() => removeUnretainedScratchDirectory(directory))
          }),
        { concurrency: SWEEP_CONCURRENCY },
      )
      const removed = swept.filter(Boolean).length
      return (
        removed +
        (yield* sweepAbandonedNamespaces(root, now)) +
        (yield* pruneStaleEvidence(root, now))
      )
    }),
  )
}
