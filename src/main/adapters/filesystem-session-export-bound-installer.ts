import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import * as Stream from 'effect/Stream'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { processEntryPaths } from './process-entries/process-entry-paths'
import { getSafeChildEnv } from '../env'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { spawnChildScript } from './process-entries/child-script-launcher'
import { assertFilesystemWriteScope } from '../utils/filesystem-write-scope'
import {
  abortValidatedChild,
  releaseValidatedChild,
  waitForChildExit,
} from '../utils/validated-child-process'
import {
  DARWIN_BOUND_INSTALL,
  LINUX_BOUND_INSTALL,
} from './filesystem-session-export-bound-installer-scripts'
import { realPathAsStored } from './filesystem/real-path-as-stored'
import { ChildOutput } from './git/child-process-run'
import { openPinnedDirectory } from './protected-files/protected-files'
import { type SessionExportCopyInstallJob } from './session-export-copy-install-job'
import { withFileSystem } from '../platform/platform-file-errors'

const INSTALL_DIAGNOSTIC_LIMIT = 4096
/** The copy-install entry the main build emits beside the main bundle (process-entries/session-export-copy-install-entry.ts). */
const COPY_INSTALL_ENTRY = processEntryPaths.sessionExportCopyInstall()

interface BoundArtifactInstallInput {
  readonly sourcePath: string
  readonly destinationPath: string
  readonly destinationRoot?: string
  readonly overwriteExisting: boolean
  readonly expectedArtifact: { readonly dev: number | bigint; readonly ino: number | bigint }
  readonly platform?: NodeJS.Platform
  readonly afterSpawn?: () => Promise<void>
}

interface BoundArtifactDescriptorInstallInput {
  /** The open artifact; its descriptor becomes the copy-install child's fourth stdio. */
  readonly sourceHandle: { readonly descriptor: number }
  readonly sourceDigest: string
  readonly destinationPath: string
  readonly destinationRoot: string
  readonly overwriteExisting: boolean
  readonly platform?: NodeJS.Platform
  readonly afterSpawn?: () => Promise<void>
  /** Test-only interleaving point before the helper pins its working directory. */
  readonly beforeSpawn?: () => Promise<void>
  /** Test-only deterministic pending name for hostile-entry interleavings. */
  readonly pendingName?: string
}

export function sameFilesystemEntry(
  left: { readonly dev: number | bigint; readonly ino: number | bigint },
  right: { readonly dev: number | bigint; readonly ino: number | bigint },
) {
  return BigInt(left.dev) === BigInt(right.dev) && BigInt(left.ino) === BigInt(right.ino)
}

/** A directory pinned without following a link, with its exact device and inode. */
async function pinDirectory(directory: string) {
  const handle = await openPinnedDirectory(directory)
  try {
    const identity = await handle.exactIdentity()
    return { handle, identity: { dev: identity.device, ino: identity.inode } }
  } catch (error) {
    await handle.close().catch(() => undefined)
    throw error
  }
}

async function installUnscopedWindowsArtifact(input: BoundArtifactInstallInput) {
  if (input.destinationRoot) {
    throw new Error(
      'Secure scoped artifact installation is unavailable on win32 because descriptor-relative rename is not supported; use streaming stdout export instead.',
    )
  }
  await withFileSystem((fs) =>
    input.overwriteExisting
      ? fs.rename(input.sourcePath, input.destinationPath)
      : Effect.andThen(
          fs.link(input.sourcePath, input.destinationPath),
          fs.remove(input.sourcePath),
        ),
  )
}

async function assertAuthorizedDestination(input: BoundArtifactInstallInput) {
  if (!input.destinationRoot) return
  const path = platformPath()
  const canonicalDestination = path.join(
    await runPlatformEffect(realPathAsStored(path.dirname(input.destinationPath))),
    path.basename(input.destinationPath),
  )
  const scope = await assertFilesystemWriteScope({
    roots: [input.destinationRoot],
    destinationPath: canonicalDestination,
  })
  if (
    path.resolve(scope.rootPath) !== path.resolve(input.destinationRoot) ||
    path.resolve(scope.destinationPath) !== path.resolve(canonicalDestination)
  ) {
    throw new Error('The export destination no longer matches its authorized filesystem scope.')
  }
}

async function assertDirectoryStillBound(
  directory: string,
  expectedDirectory: { readonly dev: number | bigint; readonly ino: number | bigint },
) {
  const current = await withFileSystem((fs) => fs.stat(directory))
  const currentDirectory = { dev: current.dev, ino: Option.getOrElse(current.ino, () => -1n) }
  if (!sameFilesystemEntry(expectedDirectory, currentDirectory)) {
    throw new Error('The export destination directory changed during installation.')
  }
}

function boundInstallArguments(
  input: BoundArtifactInstallInput,
  directoryStats: { readonly dev: number | bigint; readonly ino: number | bigint },
) {
  const path = platformPath()
  return [
    '-c',
    (input.platform ?? process.platform) === 'darwin' ? DARWIN_BOUND_INSTALL : LINUX_BOUND_INSTALL,
    'openwaggle-export-install',
    path.basename(input.sourcePath),
    path.basename(input.destinationPath),
    `${directoryStats.dev}:${directoryStats.ino}`,
    `${input.expectedArtifact.dev}:${input.expectedArtifact.ino}`,
    input.overwriteExisting ? 'overwrite' : 'create',
  ]
}

/**
 * Runs the bound install script in the pinned directory. The script checks the directory and the
 * artifact, prints `ready` and waits for a line on its standard input; it gets that line only
 * after `afterSpawn` ran, and is stopped instead when that fails.
 */
async function runBoundInstall(
  input: BoundArtifactInstallInput,
  directory: string,
  directoryStats: { readonly dev: number | bigint; readonly ino: number | bigint },
) {
  const diagnostic = new ChildOutput(INSTALL_DIAGNOSTIC_LIMIT)
  const exitCode = await runPlatformEffect(
    Effect.scoped(
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner
        const release = yield* Deferred.make<void>()
        const handle = yield* spawner.spawn(
          ChildProcess.make('/bin/sh', boundInstallArguments(input, directoryStats), {
            cwd: directory,
            env: getSafeChildEnv(),
            detached: false,
            stdin: Stream.fromEffect(Deferred.await(release)).pipe(
              Stream.map(() => new TextEncoder().encode('\n')),
            ),
          }),
        )
        // Read to its end, past what is kept, so a long diagnostic cannot fill the pipe.
        const stderr = yield* Stream.runForEach(handle.stderr, (chunk) =>
          Effect.sync(() => diagnostic.add(chunk)),
        ).pipe(Effect.ignore, Effect.forkScoped)
        const ready = yield* Stream.runHead(handle.stdout)
        if (Option.isNone(ready)) {
          const exited = yield* handle.exitCode
          yield* Fiber.join(stderr)
          return yield* Effect.fail(
            new Error(`Descriptor-bound export helper exited before validation (${exited}).`),
          )
        }
        if (input.afterSpawn) {
          yield* Effect.tryPromise({ try: input.afterSpawn, catch: (cause) => cause })
        }
        yield* Deferred.succeed(release, undefined)
        const exited = yield* handle.exitCode
        yield* Fiber.join(stderr)
        return exited
      }),
    ),
  )
  if (exitCode === 0) return
  const diagnosticText = diagnostic.text().trim()
  throw new Error(
    `The descriptor-bound export installation failed with exit code ${exitCode}${diagnosticText ? `: ${diagnosticText}` : '.'}`,
  )
}

export async function installArtifactInBoundDirectory(input: BoundArtifactInstallInput) {
  const path = platformPath()
  const directory = path.dirname(input.destinationPath)
  if (path.dirname(input.sourcePath) !== directory) {
    throw new Error('The staged export artifact must share its destination directory.')
  }
  if ((input.platform ?? process.platform) === 'win32') {
    await installUnscopedWindowsArtifact(input)
    return
  }
  if (input.destinationRoot) {
    throw new Error('Scoped export installation requires an open staging descriptor.')
  }
  const pinned = await pinDirectory(directory)
  try {
    await assertAuthorizedDestination(input)
    await assertDirectoryStillBound(directory, pinned.identity)
    await runBoundInstall(input, directory, pinned.identity)
  } finally {
    await pinned.handle.close()
  }
}

export async function installArtifactDescriptorInBoundDirectory(
  input: BoundArtifactDescriptorInstallInput,
) {
  const platform = input.platform ?? process.platform
  if (platform === 'win32') {
    throw new Error(
      'Secure scoped artifact installation is unavailable on win32; use streaming stdout export instead.',
    )
  }
  const path = platformPath()
  const directory = path.dirname(input.destinationPath)
  const pinned = await pinDirectory(directory)
  let pinnedRoot: Awaited<ReturnType<typeof pinDirectory>> | undefined
  try {
    pinnedRoot = await pinDirectory(input.destinationRoot)
    const directoryStats = pinned.identity
    const expectedCanonicalDirectory = await runPlatformEffect(realPathAsStored(directory))
    const pendingName =
      input.pendingName ?? `.openwaggle-export-${globalThis.crypto.randomUUID()}.pending`
    const job = {
      pendingName,
      destinationName: path.basename(input.destinationPath),
      expectedDirectory: `${directoryStats.dev}:${directoryStats.ino}`,
      expectedDigest: input.sourceDigest,
      mode: input.overwriteExisting ? 'overwrite' : 'create',
    } satisfies SessionExportCopyInstallJob
    await input.beforeSpawn?.()
    const child = spawnChildScript(COPY_INSTALL_ENTRY, job, {
      cwd: directory,
      env: getSafeChildEnv(),
      stdio: ['pipe', 'pipe', 'pipe', input.sourceHandle.descriptor],
    })
    const exitCodePromise = waitForChildExit(child)
    try {
      await assertAuthorizedDestination({
        sourcePath: input.destinationPath,
        destinationPath: input.destinationPath,
        destinationRoot: input.destinationRoot,
        overwriteExisting: input.overwriteExisting,
        expectedArtifact: { dev: 0, ino: 0 },
      })
      if ((await runPlatformEffect(realPathAsStored(directory))) !== expectedCanonicalDirectory) {
        throw new Error('The export destination directory changed during installation.')
      }
      await assertDirectoryStillBound(directory, directoryStats)
      await releaseValidatedChild({
        child,
        label: 'Descriptor-bound export copy helper',
        ...(input.afterSpawn ? { afterValidation: input.afterSpawn } : {}),
      })
    } catch (error) {
      await abortValidatedChild(child, exitCodePromise)
      throw error
    }
    const exitCode = await exitCodePromise
    if (exitCode !== 0) {
      throw new Error(`The descriptor-bound export copy-install failed (${exitCode}).`)
    }
  } finally {
    await Promise.all([pinned.handle.close(), pinnedRoot?.handle.close()])
  }
}
