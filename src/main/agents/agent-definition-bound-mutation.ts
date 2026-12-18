import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import {
  type FileIdentity,
  fileIdentityOf,
  fileIdentityText,
  sameFileIdentity,
} from '../adapters/filesystem/file-identity'
import {
  openPinnedDirectory,
  type ProtectedFileHandle,
} from '../adapters/protected-files/protected-files'
import { processEntryPaths } from '../adapters/process-entries/process-entry-paths'
import { getSafeChildEnv } from '../env'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { spawnChildScript } from '../adapters/process-entries/child-script-launcher'
import {
  abortValidatedChild,
  releaseValidatedChild,
  waitForChildExit,
} from '../utils/validated-child-process'
import {
  type AgentDefinitionMutationFault,
  type AgentDefinitionMutationJob,
} from './agent-definition-mutation-job'

const MAX_MUTATION_DIAGNOSTIC_BYTES = 64 * 1024

/** The mutation entry the main build emits beside the main bundle (process-entries/agent-definition-mutation-entry.ts). */
const DEFINITION_MUTATION_ENTRY = processEntryPaths.agentDefinitionMutation()

async function validateDefinitionDirectory(input: {
  readonly rootPath: string
  readonly directory: string
  readonly rootStats: FileIdentity
  readonly directoryStats: FileIdentity
  readonly expectedDirectoryIdentity: string
  readonly expectedCanonicalDirectory: string
}) {
  const paths = platformPath()
  const [canonicalRoot, canonicalDirectory, currentRoot, currentDirectory] =
    await runPlatformEffect(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        return yield* Effect.all(
          [
            realPathAsStored(input.rootPath),
            realPathAsStored(input.directory),
            fs.stat(input.rootPath),
            fs.stat(input.directory),
          ],
          { concurrency: 'unbounded' },
        )
      }),
    )
  const relativeDirectory = paths.relative(canonicalRoot, canonicalDirectory)
  const escaped = relativeDirectory.startsWith('..') || paths.isAbsolute(relativeDirectory)
  if (escaped || canonicalDirectory !== input.expectedCanonicalDirectory) {
    throw new Error('Agent definition mutation escaped its trusted root.')
  }
  const changed =
    fileIdentityText(input.directoryStats) !== input.expectedDirectoryIdentity ||
    !sameFileIdentity(input.directoryStats, fileIdentityOf(currentDirectory)) ||
    !sameFileIdentity(input.rootStats, fileIdentityOf(currentRoot))
  if (changed) throw new Error('Agent definition directory changed after authorization.')
}

async function bindMutationDirectories(input: {
  readonly rootPath: string
  readonly directory: string
  readonly platform: NodeJS.Platform
}) {
  const rootHandle =
    input.platform === 'win32' ? undefined : await openPinnedDirectory(input.rootPath)
  let directoryHandle: ProtectedFileHandle | undefined
  try {
    directoryHandle =
      input.platform === 'win32' ? undefined : await openPinnedDirectory(input.directory)
    const [directoryEntry, rootEntry] = await runPlatformEffect(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        return yield* Effect.all([fs.lstat(input.directory), fs.lstat(input.rootPath)], {
          concurrency: 'unbounded',
        })
      }),
    )
    if (directoryEntry.type !== 'Directory' || rootEntry.type !== 'Directory') {
      throw new Error('Agent definition mutation requires trusted directories.')
    }
    const directoryStats: FileIdentity = directoryHandle
      ? await directoryHandle.status()
      : fileIdentityOf(directoryEntry)
    const rootStats: FileIdentity = rootHandle
      ? await rootHandle.status()
      : fileIdentityOf(rootEntry)
    return {
      rootHandle,
      directoryHandle,
      directoryStats,
      rootStats,
      expectedCanonicalDirectory: await runPlatformEffect(realPathAsStored(input.directory)),
    }
  } catch (error) {
    await Promise.all([rootHandle?.close(), directoryHandle?.close()])
    throw error
  }
}

function spawnMutationChild(
  input: Parameters<typeof mutateDefinitionInBoundDirectory>[0],
  directoryIdentity: string,
) {
  const paths = platformPath()
  const displaced = `.${paths.basename(input.destinationPath)}.${globalThis.crypto.randomUUID()}.displaced`
  return spawnChildScript(
    DEFINITION_MUTATION_ENTRY,
    {
      mode: input.mode,
      destination: paths.basename(input.destinationPath),
      pending: input.pendingName,
      displaced,
      expectedDirectory: directoryIdentity,
      expectedIdentity: input.expectedIdentity ?? 'missing',
      expectedDigest: input.expectedContentDigest ?? 'missing',
      sourceDigest: input.sourceDigest ?? 'none',
      faultInjection: input.faultInjection ?? 'none',
    } satisfies AgentDefinitionMutationJob,
    {
      env: getSafeChildEnv(),
      cwd: input.directory,
      stdio: ['pipe', 'pipe', 'pipe', input.sourceHandle?.descriptor ?? 'ignore'],
    },
  )
}

export async function mutateDefinitionInBoundDirectory(input: {
  readonly rootPath: string
  readonly directory: string
  readonly destinationPath: string
  readonly pendingName: string
  readonly mode: 'create' | 'replace' | 'delete'
  readonly expectedIdentity?: string
  readonly expectedContentDigest?: string
  readonly expectedDirectoryIdentity: string
  readonly sourceHandle?: ProtectedFileHandle
  readonly sourceDigest?: string
  readonly beforeMutation?: () => Promise<void>
  readonly beforeSpawn?: () => Promise<void>
  readonly platform?: NodeJS.Platform
  readonly faultInjection?: Exclude<AgentDefinitionMutationFault, 'none'>
}) {
  const platform = input.platform ?? process.platform
  const binding = await bindMutationDirectories({
    rootPath: input.rootPath,
    directory: input.directory,
    platform,
  })
  try {
    await input.beforeSpawn?.()
    const child = spawnMutationChild(input, fileIdentityText(binding.directoryStats))
    let diagnostic = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      if (diagnostic.length < MAX_MUTATION_DIAGNOSTIC_BYTES) diagnostic += chunk
    })
    const exitCodePromise = waitForChildExit(child)
    try {
      await validateDefinitionDirectory({
        rootPath: input.rootPath,
        directory: input.directory,
        rootStats: binding.rootStats,
        directoryStats: binding.directoryStats,
        expectedDirectoryIdentity: input.expectedDirectoryIdentity,
        expectedCanonicalDirectory: binding.expectedCanonicalDirectory,
      })
      await releaseValidatedChild({
        child,
        label: 'Agent definition mutation helper',
        ...(input.beforeMutation ? { afterValidation: input.beforeMutation } : {}),
      })
    } catch (error) {
      await abortValidatedChild(child, exitCodePromise)
      throw error
    }
    const exitCode = await exitCodePromise
    if (exitCode !== 0) {
      throw new Error(
        `Descriptor-bound Agent definition mutation failed (${exitCode}): ${diagnostic.trim()}`,
      )
    }
  } finally {
    await Promise.all([binding.rootHandle?.close(), binding.directoryHandle?.close()])
  }
}
