import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { allInOrder } from '@shared/utils/all-in-order'
import { processEntryPaths } from '../adapters/process-entries/process-entry-paths'
import { getSafeChildEnv } from '../env'
import { spawnChildScript } from '../adapters/process-entries/child-script-launcher'
import { ensureDirectoryPathPinned } from '../utils/pinned-directory-creation'
import { abortValidatedChild, waitForChildExit } from '../utils/validated-child-process'
import type { ExpectedShim, ManagedShimMutationInput } from './cli-shim-bound-mutation'
import { type CliShimMutationJob } from './cli-shim-mutation-job'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { temporaryDirectory } from '../adapters/platform/platform-info'
import {
  type FileIdentity,
  fileIdentityOf,
  fileIdentityText,
  sameFileIdentity,
} from '../adapters/filesystem/file-identity'
import {
  openPinnedDirectory,
  openReadDescriptor,
  type ProtectedFileHandle,
} from '../adapters/protected-files/protected-files'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { withFileSystem } from '../platform/platform-file-errors'

const EXECUTABLE_MODE = 0o755
const OWNER_DIRECTORY_MODE = 0o700
const MAX_MUTATION_DIAGNOSTIC_BYTES = 16 * 1024
/** The mutation entry the main build emits beside the main bundle (process-entries/cli-shim-mutation-entry.ts). */
const CLI_SHIM_MUTATION_ENTRY = processEntryPaths.cliShimMutation()

async function validateCommandDirectory(input: {
  readonly homeDirectory: string
  readonly directory: string
  readonly expected: FileIdentity
  readonly expectedCanonicalDirectory: string
}) {
  const paths = platformPath()
  const [canonicalHome, canonicalDirectory, current] = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* Effect.all(
        [
          realPathAsStored(input.homeDirectory),
          realPathAsStored(input.directory),
          fs.stat(input.directory),
        ],
        { concurrency: 'unbounded' },
      )
    }),
  )
  const relative = paths.relative(canonicalHome, canonicalDirectory)
  const escaped =
    relative.startsWith('..') ||
    paths.isAbsolute(relative) ||
    canonicalDirectory !== input.expectedCanonicalDirectory
  const changed = !sameFileIdentity(fileIdentityOf(current), input.expected)
  if (escaped || changed) throw new Error('The CLI command directory changed before mutation.')
}

function mutationJob(input: {
  readonly mode: 'create' | 'replace' | 'remove'
  readonly target: string
  readonly pendingName: string
  readonly directoryIdentity: string
  readonly expectedTarget?: ExpectedShim
}) {
  return {
    mode: input.mode,
    target: platformPath().basename(input.target),
    pendingName: input.pendingName,
    expectedDirectory: input.directoryIdentity,
    expectedIdentity: input.expectedTarget?.identity ?? 'missing',
    expectedDigest: input.expectedTarget?.digest ?? 'missing',
  } satisfies CliShimMutationJob
}

type MutationChild = ReturnType<typeof spawnChildScript>

function captureDiagnostic(child: MutationChild) {
  let diagnostic = ''
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk: string) => {
    if (diagnostic.length < MAX_MUTATION_DIAGNOSTIC_BYTES) diagnostic += chunk
  })
  return () => diagnostic.trim()
}

function waitForMutationMarker(child: MutationChild, expected: string) {
  return new Promise<void>((resolve, reject) => {
    let output = ''
    const onData = (chunk: Buffer | string) => {
      output += chunk.toString()
      if (!output.includes(`${expected}\n`)) return
      cleanup()
      resolve()
    }
    const onError = (error: Error) => {
      cleanup()
      reject(error)
    }
    const onClose = (code: number | null) => {
      cleanup()
      reject(new Error(`CLI shim mutation helper exited before ${expected} (${code}).`))
    }
    const cleanup = () => {
      child.stdout?.off('data', onData)
      child.off('error', onError)
      child.off('close', onClose)
    }
    child.stdout?.on('data', onData)
    child.once('error', onError)
    child.once('close', onClose)
  })
}

async function releaseMutationChild(input: {
  readonly child: MutationChild
  readonly mode: 'create' | 'replace' | 'remove'
  readonly beforeManagedReplacement?: () => Promise<void>
  readonly beforeManagedCommit?: () => Promise<void>
  readonly afterManagedDisplacement?: () => Promise<void>
}) {
  await waitForMutationMarker(input.child, 'ready')
  if (input.mode === 'replace') await input.beforeManagedReplacement?.()
  if (input.mode === 'create') {
    input.child.stdin?.end('\n')
    return
  }
  const validated = waitForMutationMarker(input.child, 'validated')
  input.child.stdin?.write('\n')
  await validated
  await input.beforeManagedCommit?.()
  const displaced = waitForMutationMarker(input.child, 'displaced')
  input.child.stdin?.write('\n')
  await displaced
  await input.afterManagedDisplacement?.()
  input.child.stdin?.end('\n')
}

export async function runManagedShimMutationInternal(input: ManagedShimMutationInput) {
  const paths = platformPath()
  const directory = paths.dirname(input.target)
  await ensureDirectoryPathPinned({ targetDirectory: directory, mode: EXECUTABLE_MODE })
  const directoryHandle = await openPinnedDirectory(directory)
  const [directoryStats, expectedCanonicalDirectory] = await allInOrder([
    directoryHandle.status(),
    runPlatformEffect(realPathAsStored(directory)),
  ])
  const workingRoot = await withFileSystem((fs) =>
    fs.makeTempDirectory({ directory: temporaryDirectory(), prefix: 'openwaggle-cli-shim-' }),
  )
  const sourcePath = paths.join(workingRoot, 'shim.pending')
  const pendingName = `.openwaggle-${process.pid}-${globalThis.crypto.randomUUID()}.pending`
  let sourceHandle: ProtectedFileHandle | undefined
  try {
    await withFileSystem((fs) => fs.chmod(workingRoot, OWNER_DIRECTORY_MODE))
    const content = input.expectedContent
    if (content !== undefined) {
      await withFileSystem((fs) =>
        fs.writeFileString(sourcePath, content, { flag: 'wx', mode: EXECUTABLE_MODE }),
      )
      sourceHandle = await openReadDescriptor(sourcePath)
    }
    await input.service.beforeManagedSpawn?.({ directory, pendingName })
    const child = spawnChildScript(
      CLI_SHIM_MUTATION_ENTRY,
      mutationJob({
        mode: input.mode,
        target: input.target,
        pendingName,
        directoryIdentity: fileIdentityText(directoryStats),
        ...(input.expectedTarget ? { expectedTarget: input.expectedTarget } : {}),
      }),
      {
        cwd: directory,
        env: getSafeChildEnv(),
        stdio: ['pipe', 'pipe', 'pipe', sourceHandle?.descriptor ?? 'ignore'],
      },
    )
    const diagnostic = captureDiagnostic(child)
    const exitCodePromise = waitForChildExit(child)
    try {
      await validateCommandDirectory({
        homeDirectory: input.service.homeDirectory,
        directory,
        expected: directoryStats,
        expectedCanonicalDirectory,
      })
      await releaseMutationChild({
        child,
        mode: input.mode,
        ...(input.service.beforeManagedReplacement
          ? { beforeManagedReplacement: input.service.beforeManagedReplacement }
          : {}),
        ...(input.service.beforeManagedCommit
          ? { beforeManagedCommit: input.service.beforeManagedCommit }
          : {}),
        ...(input.service.afterManagedDisplacement
          ? { afterManagedDisplacement: input.service.afterManagedDisplacement }
          : {}),
      })
    } catch (error) {
      await abortValidatedChild(child, exitCodePromise)
      throw error
    }
    const exitCode = await exitCodePromise
    if (exitCode !== 0) {
      const detail = diagnostic()
      throw new Error(
        detail
          ? `The CLI path changed during mutation; OpenWaggle did not modify it: ${detail}`
          : 'The CLI path changed during mutation; OpenWaggle did not modify it.',
      )
    }
  } finally {
    await Promise.all([
      directoryHandle.close(),
      sourceHandle?.close(),
      withFileSystem((fs) => fs.remove(workingRoot, { recursive: true, force: true })),
    ])
  }
}
