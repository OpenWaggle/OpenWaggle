import { randomUUID } from 'node:crypto'
import type { FileHandle } from 'node:fs/promises'
import fs from 'node:fs/promises'
import path from 'node:path'
import { getSafeChildEnv } from '../env'
import { spawnChildScript } from '../utils/child-script-spawn'
import {
  abortValidatedChild,
  releaseValidatedChild,
  waitForChildExit,
} from '../utils/validated-child-process'
import {
  OWNED_FILE_MISSING_EXIT_CODE,
  type OwnedFileJob,
  PROFILE_CREDENTIAL_OWNED_FILE_NAME,
} from './profile-credential-owned-file-job'

const filesystemConstants = process.getBuiltinModule('node:fs').constants
const OPEN_DIRECTORY_NO_FOLLOW =
  filesystemConstants.O_RDONLY |
  (filesystemConstants.O_DIRECTORY ?? 0) |
  (filesystemConstants.O_NOFOLLOW ?? 0)
/** The owned-file entry the main build emits beside the main bundle (profile-credential-owned-file-entry.ts). */
const OWNED_FILE_ENTRY = path.join(__dirname, PROFILE_CREDENTIAL_OWNED_FILE_NAME)

function spawnOwnedFileHelper(
  input: {
    readonly directory: string
    readonly operation: 'read' | 'write' | 'unlink' | 'list'
    readonly name?: string
    readonly prefix?: string
    readonly suffix?: string
    readonly sourceHandle?: FileHandle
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
      stdio: ['pipe', 'pipe', 'pipe', input.sourceHandle?.fd ?? 'ignore'],
    },
  )
}

/**
 * The identity of an open directory that a later boot can compare (inode plus birth time). The
 * `dev:ino` string next to it pins the directory only within this process: macOS renumbers
 * volumes at mount, so `st_dev` changes across reboots.
 */
export async function readDurableDirectoryIdentity(directoryHandle: FileHandle) {
  const stats = await directoryHandle.stat({ bigint: true })
  return {
    device: stats.dev.toString(),
    inode: stats.ino.toString(),
    birthtime: stats.birthtimeNs.toString(),
  }
}

async function runOwnedFileOperation(input: {
  readonly directory: string
  readonly operation: 'read' | 'write' | 'unlink' | 'list'
  readonly name?: string
  readonly prefix?: string
  readonly suffix?: string
  readonly sourceHandle?: FileHandle
  readonly expectedIdentity?: string
  readonly displacedName?: string
  readonly beforeOperation?: () => Promise<void>
  readonly beforeSpawn?: () => Promise<void>
}) {
  const directoryHandle = await fs.open(input.directory, OPEN_DIRECTORY_NO_FOLLOW)
  try {
    const stats = await directoryHandle.stat()
    const durableDirectoryIdentity = await readDurableDirectoryIdentity(directoryHandle)
    const canonicalDirectory = await fs.realpath(input.directory)
    await input.beforeSpawn?.()
    const child = spawnOwnedFileHelper(input, `${stats.dev}:${stats.ino}`)
    let output = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      output += chunk
    })
    const exitCodePromise = waitForChildExit(child)
    try {
      const [currentPath, currentStats] = await Promise.all([
        fs.realpath(input.directory),
        fs.stat(input.directory),
      ])
      if (
        currentPath !== canonicalDirectory ||
        currentStats.dev !== stats.dev ||
        currentStats.ino !== stats.ino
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
      return {
        result: undefined,
        directoryIdentity: `${stats.dev}:${stats.ino}`,
        durableDirectoryIdentity,
      }
    }
    if (exitCode !== 0) throw new Error('Protected credential storage changed during access.')
    return {
      result: output.match(/result=([^\n]*)$/)?.[1] ?? '',
      directoryIdentity: `${stats.dev}:${stats.ino}`,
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
  readonly sourceHandle: FileHandle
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
  const displacedName = `.openwaggle-owned-${randomUUID()}.displaced`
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
