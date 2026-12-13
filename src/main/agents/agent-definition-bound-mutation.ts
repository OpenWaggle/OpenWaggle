import { randomUUID } from 'node:crypto'
import fs, { type FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { getSafeChildEnv } from '../env'
import { spawnChildScript } from '../utils/child-script-spawn'
import {
  abortValidatedChild,
  releaseValidatedChild,
  waitForChildExit,
} from '../utils/validated-child-process'
import {
  AGENT_DEFINITION_MUTATION_FILE_NAME,
  type AgentDefinitionMutationFault,
  type AgentDefinitionMutationJob,
} from './agent-definition-mutation-job'

const filesystemConstants = process.getBuiltinModule('node:fs').constants
const OPEN_DIRECTORY_NO_FOLLOW =
  filesystemConstants.O_RDONLY |
  (filesystemConstants.O_DIRECTORY ?? 0) |
  (filesystemConstants.O_NOFOLLOW ?? 0)
const MAX_MUTATION_DIAGNOSTIC_BYTES = 64 * 1024

/** The mutation entry the main build emits beside the main bundle (agent-definition-mutation-entry.ts). */
const DEFINITION_MUTATION_ENTRY = path.join(__dirname, AGENT_DEFINITION_MUTATION_FILE_NAME)

async function validateDefinitionDirectory(input: {
  readonly rootPath: string
  readonly directory: string
  readonly rootStats: { readonly dev: number; readonly ino: number }
  readonly directoryStats: { readonly dev: number; readonly ino: number }
  readonly expectedDirectoryIdentity: string
  readonly expectedCanonicalDirectory: string
}) {
  const [canonicalRoot, canonicalDirectory, currentRoot, currentDirectory] = await Promise.all([
    fs.realpath(input.rootPath),
    fs.realpath(input.directory),
    fs.stat(input.rootPath),
    fs.stat(input.directory),
  ])
  const relativeDirectory = path.relative(canonicalRoot, canonicalDirectory)
  const escaped = relativeDirectory.startsWith('..') || path.isAbsolute(relativeDirectory)
  if (escaped || canonicalDirectory !== input.expectedCanonicalDirectory) {
    throw new Error('Agent definition mutation escaped its trusted root.')
  }
  const changed =
    `${input.directoryStats.dev}:${input.directoryStats.ino}` !== input.expectedDirectoryIdentity ||
    input.directoryStats.dev !== currentDirectory.dev ||
    input.directoryStats.ino !== currentDirectory.ino ||
    input.rootStats.dev !== currentRoot.dev ||
    input.rootStats.ino !== currentRoot.ino
  if (changed) throw new Error('Agent definition directory changed after authorization.')
}

async function bindMutationDirectories(input: {
  readonly rootPath: string
  readonly directory: string
  readonly platform: NodeJS.Platform
}) {
  const rootHandle =
    input.platform === 'win32' ? undefined : await fs.open(input.rootPath, OPEN_DIRECTORY_NO_FOLLOW)
  let directoryHandle: FileHandle | undefined
  try {
    directoryHandle =
      input.platform === 'win32'
        ? undefined
        : await fs.open(input.directory, OPEN_DIRECTORY_NO_FOLLOW)
    const [directoryEntry, rootEntry] = await Promise.all([
      fs.lstat(input.directory),
      fs.lstat(input.rootPath),
    ])
    if (
      directoryEntry.isSymbolicLink() ||
      !directoryEntry.isDirectory() ||
      rootEntry.isSymbolicLink() ||
      !rootEntry.isDirectory()
    ) {
      throw new Error('Agent definition mutation requires trusted directories.')
    }
    return {
      rootHandle,
      directoryHandle,
      directoryStats: directoryHandle ? await directoryHandle.stat() : directoryEntry,
      rootStats: rootHandle ? await rootHandle.stat() : rootEntry,
      expectedCanonicalDirectory: await fs.realpath(input.directory),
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
  const displaced = `.${path.basename(input.destinationPath)}.${randomUUID()}.displaced`
  return spawnChildScript(
    DEFINITION_MUTATION_ENTRY,
    {
      mode: input.mode,
      destination: path.basename(input.destinationPath),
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
      stdio: ['pipe', 'pipe', 'pipe', input.sourceHandle?.fd ?? 'ignore'],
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
  readonly sourceHandle?: FileHandle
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
    const child = spawnMutationChild(
      input,
      `${binding.directoryStats.dev}:${binding.directoryStats.ino}`,
    )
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
