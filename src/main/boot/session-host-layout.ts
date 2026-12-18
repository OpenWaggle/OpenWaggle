/**
 * Where a profile's Session Host keeps its state and Unix socket: plain path arithmetic with no
 * OpenWaggle runtime imports, so the boot shim can find out whether a Host may already be running
 * before the main bundle loads (session-host-prelaunch.ts). It lives with the shim, which owns
 * `node:path` (ADR 0089), because the platform services do not exist yet when the shim runs;
 * `session-host/local-session-paths.ts` builds the full Host paths on the same layout.
 */
import { join, resolve } from 'node:path'
import { sha256 } from '../adapters/platform/hashing'
import { DATABASE_FILE_NAME } from '../services/database-constants'

export const SESSION_HOST_STATE_DIRECTORY = 'session-host'
export const SESSION_HOST_DATABASE_FILE = 'session-host.sqlite'
export const SESSION_HOST_SOCKET_FILE = 'host.sock'
/** The shortest Unix socket path limit among supported platforms (macOS: 104 bytes). */
const PORTABLE_UNIX_SOCKET_PATH_BYTES = 100
const PORTABLE_TEMPORARY_ROOT = '/tmp'
const ENDPOINT_HASH_CHARACTERS = 20

export function sessionHostStateRoot(userDataRoot: string) {
  return join(userDataRoot, SESSION_HOST_STATE_DIRECTORY)
}

/**
 * The file in the Host state root that says a process is launching this profile's Host: it holds
 * that process's id (`session-host/host-launch-claim.ts`). A client that finds it claimed by
 * another live process waits for that Host instead of launching its own.
 */
export const SESSION_HOST_LAUNCH_CLAIM_FILE = 'host-launch.pid'

export function sessionHostLaunchClaimPath(stateRoot: string) {
  return join(stateRoot, SESSION_HOST_LAUNCH_CLAIM_FILE)
}

export function sessionHostDatabasePath(userDataRoot: string) {
  return join(sessionHostStateRoot(userDataRoot), SESSION_HOST_DATABASE_FILE)
}

/** The desktop app's store from before the Session Host, which the first Host start moves. */
export function legacySessionDatabasePath(userDataRoot: string) {
  return join(userDataRoot, DATABASE_FILE_NAME)
}

function fitsUnixSocketPath(endpoint: string) {
  return Buffer.byteLength(endpoint, 'utf8') <= PORTABLE_UNIX_SOCKET_PATH_BYTES
}

function endpointHash(userDataRoot: string) {
  return sha256(resolve(userDataRoot), 'hex').slice(0, ENDPOINT_HASH_CHARACTERS)
}

export interface UnixSessionHostEndpoint {
  readonly endpoint: string
  readonly endpointDirectory: string
}

/**
 * The profile's Unix socket: in its own state directory, or, when that path is too long for a
 * socket, in a per-profile directory under the Host temp directory (`temporaryRoot`), or `/tmp`.
 */
export function unixSessionHostEndpoint(userDataRoot: string, temporaryRoot: () => string) {
  const stateRoot = sessionHostStateRoot(userDataRoot)
  const preferredEndpoint = join(stateRoot, SESSION_HOST_SOCKET_FILE)
  if (fitsUnixSocketPath(preferredEndpoint)) {
    const result: UnixSessionHostEndpoint = {
      endpoint: preferredEndpoint,
      endpointDirectory: stateRoot,
    }
    return result
  }
  const endpointDirectoryName = `owsh-${endpointHash(userDataRoot)}`
  const temporaryEndpointDirectory = join(temporaryRoot(), endpointDirectoryName)
  const endpointDirectory = fitsUnixSocketPath(
    join(temporaryEndpointDirectory, SESSION_HOST_SOCKET_FILE),
  )
    ? temporaryEndpointDirectory
    : join(PORTABLE_TEMPORARY_ROOT, endpointDirectoryName)
  const result: UnixSessionHostEndpoint = {
    endpoint: join(endpointDirectory, SESSION_HOST_SOCKET_FILE),
    endpointDirectory,
  }
  return result
}
