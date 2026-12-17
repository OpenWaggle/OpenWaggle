/**
 * What is at the CLI command path, read on the platform FileSystem (ADR 0089): the managed shim's
 * text and identity, or the app link an older macOS installer made.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { sha256 } from '../adapters/platform/hashing'
import { fileText } from '../adapters/platform-file-access'
import { fileIdentityOf, fileIdentityText } from '../adapters/filesystem/file-identity'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { isPlatformFailure } from '../platform/platform-file-errors'

/** `effect`, with nothing at the path read as `missing`; any other failure stays a failure. */
function orWhenMissing<A, B, E, R>(effect: Effect.Effect<A, E, R>, missing: B) {
  return effect.pipe(
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'NotFound'),
      () => Effect.succeed(missing),
    ),
  )
}

/** The command path's file, a `conflict` when something else is there, or `missing`. */
export function readCommand(command: string) {
  const read = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const entry = yield* fs.lstat(command)
    if (entry.type !== 'File') return { kind: 'conflict' as const }
    const content = yield* fileText(command)
    return {
      kind: 'file' as const,
      content,
      // Compared by the mutation helper (cli-shim-mutation-entry.ts) with its own `fstat`.
      identity: fileIdentityText(fileIdentityOf(entry)),
      digest: sha256(content, 'hex'),
    }
  })
  return runPlatformEffect(orWhenMissing(read, { kind: 'missing' as const }))
}

/** Whether the command path is a link to `executablePath` that reaches a file. */
export function commandLinksToApp(target: string, executablePath: string) {
  const path = platformPath()
  const linksToApp = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const link = yield* fs.lstat(target)
    if (link.type !== 'SymbolicLink') return false
    const destination = yield* fs.readLink(target)
    if (path.resolve(path.dirname(target), destination) !== path.resolve(executablePath)) {
      return false
    }
    return (yield* fs.stat(target)).type === 'File'
  })
  return runPlatformEffect(orWhenMissing(linksToApp, false))
}
