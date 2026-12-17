import {
  pinnedDirectoriesSupported,
  openPinnedDirectory,
} from '../adapters/protected-files/protected-files'
import { osPlatform, processCredentials } from '../adapters/platform/platform-info'
import { randomToken } from '../adapters/platform/random'
import { platformPath } from '../platform/platform-services'
import { hostTemporaryDirectory } from '../utils/session-scratch-directory'
import {
  legacySessionDatabasePath,
  sessionHostDatabasePath,
  sessionHostStateRoot,
  unixSessionHostEndpoint,
} from '../boot/session-host-layout'
import { secureWindowsUserOnly, type WindowsUserOnlySecurity } from './windows-user-only-security'
import { withFileSystem } from '../platform/platform-file-errors'

const WINDOWS_ENDPOINT_CAPABILITY_BYTES = 32
const WINDOWS_ENDPOINT_CAPABILITY_PATTERN = /^[A-Za-z0-9_-]{43}$/
const WINDOWS_ENDPOINT_CAPABILITY_FILE = 'endpoint.capability'
/**
 * Windows refuses to replace a file another process holds open without delete sharing, which an
 * antivirus scan or the Windows PowerShell helper that just secured the file does for a moment.
 * It reports that as EPERM, EBUSY or EACCES, so a rename that hits one of them is tried again.
 */
const TRANSIENT_RENAME_CODES = ['EPERM', 'EBUSY', 'EACCES']
const RENAME_ATTEMPTS = 8
const RENAME_RETRY_BASE_DELAY_MS = 25
const OWNER_DIRECTORY_MODE = 0o700
const OWNER_FILE_MODE = 0o600

export interface LocalSessionHostPaths {
  readonly stateRoot: string
  readonly legacyDatabasePath: string
  readonly databasePath: string
  readonly recoveryDatabasePath: string
  readonly credentialPath: string
  readonly endpoint: string
  readonly endpointDirectory: string | null
  readonly endpointCapabilityPath: string | null
}

export function resolveLocalSessionHostPaths(input: {
  readonly userDataRoot: string
  readonly platform?: NodeJS.Platform
  readonly temporaryRoot?: string
}) {
  const path = platformPath()
  const platform = input.platform ?? osPlatform()
  const stateRoot = sessionHostStateRoot(input.userDataRoot)
  const legacyDatabasePath = legacySessionDatabasePath(input.userDataRoot)
  const databasePath = sessionHostDatabasePath(input.userDataRoot)
  const recoveryDatabasePath = path.join(stateRoot, 'pre-cutover-openwaggle.sqlite')
  const credentialPath = path.join(stateRoot, 'local-user.credential')
  if (platform === 'win32') {
    return {
      stateRoot,
      legacyDatabasePath,
      databasePath,
      recoveryDatabasePath,
      credentialPath,
      endpoint: '',
      endpointDirectory: null,
      endpointCapabilityPath: path.join(stateRoot, WINDOWS_ENDPOINT_CAPABILITY_FILE),
    } satisfies LocalSessionHostPaths
  }

  const { endpoint, endpointDirectory } = unixSessionHostEndpoint(
    input.userDataRoot,
    // Not `os.tmpdir()`: an agent's tool process has TMPDIR set to its Session scratch directory.
    () => input.temporaryRoot ?? hostTemporaryDirectory(),
  )
  return {
    stateRoot,
    legacyDatabasePath,
    databasePath,
    recoveryDatabasePath,
    credentialPath,
    endpoint,
    endpointDirectory,
    endpointCapabilityPath: null,
  } satisfies LocalSessionHostPaths
}

const makeOwnerDirectory = (directory: string) =>
  withFileSystem((fs) =>
    fs.makeDirectory(directory, { recursive: true, mode: OWNER_DIRECTORY_MODE }),
  )
const changeMode = (target: string, mode: number) => withFileSystem((fs) => fs.chmod(target, mode))
/** Removes one file; a missing file rejects with ENOENT, as `unlink` did. */
const removeFile = (target: string) => withFileSystem((fs) => fs.remove(target))

function hasErrorCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code
}

export async function renameThroughTransientLocks(
  from: string,
  to: string,
  rename: (from: string, to: string) => Promise<void> = (from, to) =>
    withFileSystem((fs) => fs.rename(from, to)),
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms)
    }),
) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const transient = TRANSIENT_RENAME_CODES.some((code) => hasErrorCode(error, code))
      if (!transient || attempt >= RENAME_ATTEMPTS) throw error
      await sleep(RENAME_RETRY_BASE_DELAY_MS * attempt)
    }
  }
}

async function readWindowsEndpointCapability(capabilityPath: string) {
  const capability = (await withFileSystem((fs) => fs.readFileString(capabilityPath))).trim()
  if (!WINDOWS_ENDPOINT_CAPABILITY_PATTERN.test(capability)) {
    throw new Error('The Windows Local Session endpoint capability is invalid.')
  }
  return capability
}

function withWindowsEndpoint(paths: LocalSessionHostPaths, capability: string) {
  return {
    ...paths,
    endpoint: `\\\\.\\pipe\\openwaggle-${capability}-session-host`,
  }
}

async function writeProtectedWindowsEndpointCapability(
  capabilityPath: string,
  capability: string,
  secureUserOnly: WindowsUserOnlySecurity,
) {
  const path = platformPath()
  const temporaryPath = path.join(
    path.dirname(capabilityPath),
    `.${path.basename(capabilityPath)}.${globalThis.crypto.randomUUID()}.tmp`,
  )
  try {
    await withFileSystem((fs) =>
      fs.writeFileString(temporaryPath, `${capability}\n`, { mode: OWNER_FILE_MODE, flag: 'wx' }),
    )
    await secureUserOnly([{ kind: 'file', path: temporaryPath }])
    return temporaryPath
  } catch (error) {
    await removeFile(temporaryPath).catch((cleanupError: unknown) => {
      if (!hasErrorCode(cleanupError, 'ENOENT')) {
        throw new AggregateError(
          [error, cleanupError],
          'Windows endpoint capability creation and cleanup both failed.',
        )
      }
    })
    throw error
  }
}

async function windowsCapabilityFileExists(capabilityPath: string) {
  try {
    return (await withFileSystem((fs) => fs.lstat(capabilityPath))).type === 'File'
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) return false
    throw error
  }
}

async function ensureWindowsEndpointCapability(
  capabilityPath: string,
  secureUserOnly: WindowsUserOnlySecurity,
) {
  try {
    return await readWindowsEndpointCapability(capabilityPath)
  } catch (error) {
    if (!hasErrorCode(error, 'ENOENT')) throw error
  }
  const capability = randomToken(WINDOWS_ENDPOINT_CAPABILITY_BYTES)
  let temporaryPath = ''
  try {
    temporaryPath = await writeProtectedWindowsEndpointCapability(
      capabilityPath,
      capability,
      secureUserOnly,
    )
    try {
      await withFileSystem((fs) => fs.link(temporaryPath, capabilityPath))
    } catch (error) {
      if (!hasErrorCode(error, 'EEXIST')) throw error
    }
    return await readWindowsEndpointCapability(capabilityPath)
  } finally {
    if (temporaryPath) {
      await removeFile(temporaryPath).catch((error: unknown) => {
        if (!hasErrorCode(error, 'ENOENT')) throw error
      })
    }
  }
}

async function prepareUnixOwnerDirectory(directory: string, label: string) {
  const credentials = processCredentials()
  if (!pinnedDirectoriesSupported() || credentials === undefined) {
    throw new Error(`${label} cannot be prepared without Unix owner and no-follow support.`)
  }
  await makeOwnerDirectory(directory)
  let handle: Awaited<ReturnType<typeof openPinnedDirectory>>
  try {
    handle = await openPinnedDirectory(directory)
  } catch (cause) {
    throw new Error(`${label} must be a real directory owned by the current user.`, { cause })
  }
  try {
    const status = await handle.status()
    if (status.kind !== 'directory') {
      throw new Error(`${label} must be a directory.`)
    }
    if (status.uid !== credentials.uid) {
      throw new Error(`${label} must be owned by the current user.`)
    }
    await handle.chmod(OWNER_DIRECTORY_MODE)
  } finally {
    await handle.close()
  }
}

export async function prepareLocalSessionHostPaths(
  paths: LocalSessionHostPaths,
  platform: NodeJS.Platform = osPlatform(),
  secureUserOnly: WindowsUserOnlySecurity = secureWindowsUserOnly,
) {
  if (platform === 'win32') {
    const capabilityPath = paths.endpointCapabilityPath
    if (!capabilityPath) {
      throw new Error('The Windows Local Session endpoint capability path is unavailable.')
    }
    await makeOwnerDirectory(paths.stateRoot)
    await changeMode(paths.stateRoot, OWNER_DIRECTORY_MODE)
    // Each helper run is a PowerShell process, so one run secures the directory and, on every
    // launch after the first, the capability file already in it, before either is read.
    const existing = await windowsCapabilityFileExists(capabilityPath)
    if (existing) await changeMode(capabilityPath, OWNER_FILE_MODE)
    await secureUserOnly([
      { kind: 'directory', path: paths.stateRoot },
      ...(existing ? [{ kind: 'file' as const, path: capabilityPath }] : []),
    ])
    const capability = await ensureWindowsEndpointCapability(capabilityPath, secureUserOnly)
    if (!existing) {
      await changeMode(capabilityPath, OWNER_FILE_MODE)
      await secureUserOnly([{ kind: 'file', path: capabilityPath }])
    }
    return withWindowsEndpoint(paths, capability)
  }
  await prepareUnixOwnerDirectory(paths.stateRoot, 'Local Session state directory')
  if (paths.endpointDirectory && paths.endpointDirectory !== paths.stateRoot) {
    await prepareUnixOwnerDirectory(paths.endpointDirectory, 'Local Session endpoint directory')
  }
  return paths
}

export async function refreshLocalSessionHostEndpoint(
  paths: LocalSessionHostPaths,
  platform: NodeJS.Platform = osPlatform(),
) {
  if (platform !== 'win32') return paths
  const capabilityPath = paths.endpointCapabilityPath
  if (!capabilityPath) {
    throw new Error('The Windows Local Session endpoint capability path is unavailable.')
  }
  return withWindowsEndpoint(paths, await readWindowsEndpointCapability(capabilityPath))
}

export async function rotateLocalSessionHostEndpoint(
  paths: LocalSessionHostPaths,
  platform: NodeJS.Platform = osPlatform(),
  secureUserOnly: WindowsUserOnlySecurity = secureWindowsUserOnly,
) {
  if (platform !== 'win32') return paths
  const capabilityPath = paths.endpointCapabilityPath
  if (!capabilityPath) {
    throw new Error('The Windows Local Session endpoint capability path is unavailable.')
  }
  const capability = randomToken(WINDOWS_ENDPOINT_CAPABILITY_BYTES)
  const temporaryPath = await writeProtectedWindowsEndpointCapability(
    capabilityPath,
    capability,
    secureUserOnly,
  )
  try {
    await renameThroughTransientLocks(temporaryPath, capabilityPath)
    await secureUserOnly([{ kind: 'file', path: capabilityPath }])
  } catch (error) {
    await removeFile(temporaryPath).catch((cleanupError: unknown) => {
      if (!hasErrorCode(cleanupError, 'ENOENT')) {
        throw new AggregateError(
          [error, cleanupError],
          'Windows endpoint capability rotation and cleanup both failed.',
        )
      }
    })
    throw error
  }
  return withWindowsEndpoint(paths, capability)
}
