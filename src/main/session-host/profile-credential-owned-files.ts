import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { processEntryPaths } from '../adapters/process-entries/process-entry-paths'
import {
  linkStatus,
  openPinnedDirectory,
  type ProtectedFileHandle,
} from '../adapters/protected-files/protected-files'
import { getSafeChildEnv } from '../env'
import { spawnChildScript } from '../adapters/process-entries/child-script-launcher'
import {
  abortValidatedChild,
  releaseValidatedChild,
  waitForChildExit,
} from '../utils/validated-child-process'
import {
  OWNED_FILE_MISSING_EXIT_CODE,
  type OwnedFileJob,
} from './profile-credential-owned-file-job'
import { runPlatformEffect } from '../platform/platform-services'

/** The owned-file entry the main build emits beside the main bundle (process-entries/profile-credential-owned-file-entry.ts). */
const OWNED_FILE_ENTRY = processEntryPaths.profileCredentialOwnedFile()

/** An open file whose descriptor a helper process reads as its fourth stdio. */
export type CredentialSourceHandle = Pick<ProtectedFileHandle, 'descriptor'>

function spawnOwnedFileHelper(
  input: {
    readonly directory: string
    readonly operation: 'read' | 'write' | 'unlink' | 'list'
    readonly name?: string
    readonly prefix?: string
    readonly suffix?: string
    readonly sourceHandle?: CredentialSourceHandle
    readonly expectedIdentity?: string
    readonly displacedName?: string
  },
  directoryIdentity: string,
) {
  return spawnChildScript(
    OWNED_FILE_ENTRY,
    {
      operation: input.operation,
      name: input.name ?? 'unused',
      expectedDirectory: directoryIdentity,
      prefix: input.prefix ?? '',
      suffix: input.suffix ?? '',
      expectedIdentity: input.expectedIdentity ?? 'missing',
      displaced: input.displacedName ?? 'unused',
    } satisfies OwnedFileJob,
    {
      cwd: input.directory,
      env: getSafeChildEnv(),
      stdio: ['pipe', 'pipe', 'pipe', input.sourceHandle?.descriptor ?? 'ignore'],
    },
  )
}

/**
 * The identity of an open directory that a later boot can compare (inode plus birth time). The
 * `dev:ino` string next to it pins the directory only within this process: macOS renumbers
 * volumes at mount, so `st_dev` changes across reboots.
 */
export async function readDurableDirectoryIdentity(directoryHandle: ProtectedFileHandle) {
  const identity = await directoryHandle.exactIdentity()
  return {
    device: identity.device.toString(),
    inode: identity.inode.toString(),
    birthtime: identity.birthtimeNs.toString(),
  }
}

/**
 * The directory's real path as `realpathSync.native` gives it, in the letter case the file system
 * stores; Effect's `realPath` keeps the typed case on a case-insensitive volume.
 */
export function storedRealPath(directory: string) {
  return runPlatformEffect(realPathAsStored(directory))
}

async function runOwnedFileOperation(input: {
  readonly directory: string
  readonly operation: 'read' | 'write' | 'unlink' | 'list'
  readonly name?: string
  readonly prefix?: string
  readonly suffix?: string
  readonly sourceHandle?: CredentialSourceHandle
  readonly expectedIdentity?: string
  readonly displacedName?: string
  readonly beforeOperation?: () => Promise<void>
  readonly beforeSpawn?: () => Promise<void>
}) {
  const directoryHandle = await openPinnedDirectory(input.directory)
  try {
    const stats = await directoryHandle.status()
    const directoryIdentity = `${stats.device}:${stats.inode}`
    const durableDirectoryIdentity = await readDurableDirectoryIdentity(directoryHandle)
    const canonicalDirectory = await storedRealPath(input.directory)
    await input.beforeSpawn?.()
    const child = spawnOwnedFileHelper(input, directoryIdentity)
    let output = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      output += chunk
    })
    const exitCodePromise = waitForChildExit(child)
    try {
      const [currentPath, currentStats] = await Promise.all([
        storedRealPath(input.directory),
        linkStatus(input.directory),
      ])
      if (
        currentPath !== canonicalDirectory ||
        currentStats.device !== stats.device ||
        currentStats.inode !== stats.inode
      ) {
        throw new Error('Protected credential storage changed during access.')
      }
      await releaseValidatedChild({
        child,
        label: 'profile credential owned-file helper',
        ...(input.beforeOperation ? { afterValidation: input.beforeOperation } : {}),
      })
    } catch (error) {
      await abortValidatedChild(child, exitCodePromise)
      throw error
    }
    const exitCode = await exitCodePromise
    if (exitCode === OWNED_FILE_MISSING_EXIT_CODE) {
      return { result: undefined, directoryIdentity, durableDirectoryIdentity }
    }
    if (exitCode !== 0) throw new Error('Protected credential storage changed during access.')
    return {
      result: output.match(/result=([^\n]*)$/)?.[1] ?? '',
      directoryIdentity,
      durableDirectoryIdentity,
    }
  } finally {
    await directoryHandle.close()
  }
}

export async function readOwnedFile(
  directory: string,
  name: string,
  beforeOperation?: () => Promise<void>,
  beforeSpawn?: () => Promise<void>,
) {
  const output = await runOwnedFileOperation({
    directory,
    name,
    operation: 'read',
    ...(beforeOperation ? { beforeOperation } : {}),
    ...(beforeSpawn ? { beforeSpawn } : {}),
  })
  if (output.result === undefined) {
    return {
      content: undefined,
      fileIdentity: undefined,
      directoryIdentity: output.directoryIdentity,
      durableDirectoryIdentity: output.durableDirectoryIdentity,
    }
  }
  const parsed: unknown = JSON.parse(Buffer.from(output.result, 'base64').toString('utf8'))
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('content' in parsed) ||
    typeof parsed.content !== 'string' ||
    !('identity' in parsed) ||
    typeof parsed.identity !== 'string'
  ) {
    throw new Error('Protected credential storage returned an invalid file record.')
  }
  return {
    content: Buffer.from(parsed.content, 'base64'),
    fileIdentity: parsed.identity,
    directoryIdentity: output.directoryIdentity,
    durableDirectoryIdentity: output.durableDirectoryIdentity,
  }
}

export async function writeOwnedFile(input: {
  readonly directory: string
  readonly name: string
  readonly sourceHandle: CredentialSourceHandle
  readonly beforeOperation?: () => Promise<void>
  readonly beforeSpawn?: () => Promise<void>
}) {
  await runOwnedFileOperation({ ...input, operation: 'write' })
}

export async function unlinkOwnedFile(
  directory: string,
  name: string,
  expectedIdentity: string,
  beforeOperation?: () => Promise<void>,
  beforeSpawn?: () => Promise<void>,
) {
  const displacedName = `.openwaggle-owned-${globalThis.crypto.randomUUID()}.displaced`
  try {
    await runOwnedFileOperation({
      directory,
      name,
      operation: 'unlink',
      expectedIdentity,
      displacedName,
      ...(beforeOperation ? { beforeOperation } : {}),
      ...(beforeSpawn ? { beforeSpawn } : {}),
    })
  } catch (error) {
    throw new Error(
      `Protected credential cleanup failed; displaced data may remain recoverable at ${directory}/${displacedName}.`,
      { cause: error },
    )
  }
}

export async function listOwnedFiles(directory: string, prefix: string, suffix: string) {
  const result = await runOwnedFileOperation({ directory, operation: 'list', prefix, suffix })
  const parsed: unknown = JSON.parse(Buffer.from(result.result ?? '', 'base64').toString('utf8'))
  if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === 'string')) {
    throw new Error('Protected credential storage returned an invalid file listing.')
  }
  return parsed
}
