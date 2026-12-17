import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { runPlatformEffect } from '../platform/platform-services'
import { canConnectToLocalSessionHost } from './local-session-host-connect-probe'
import { secureWindowsUserOnly, type WindowsUserOnlySecurity } from './windows-user-only-security'

const OWNER_SOCKET_MODE = 0o600

export function isWindowsPipe(endpoint: string) {
  return endpoint.startsWith('\\\\.\\pipe\\')
}

/** The endpoint's own entry (not a link's target), or null when nothing is there. */
function endpointEntry(endpoint: string) {
  return FileSystem.FileSystem.use((fs) => fs.lstat(endpoint)).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === 'NotFound',
      () => Effect.succeed(null),
    ),
  )
}

const removeEndpoint = (endpoint: string) => FileSystem.FileSystem.use((fs) => fs.remove(endpoint))

export async function prepareLocalSessionEndpoint(endpoint: string) {
  if (isWindowsPipe(endpoint)) return
  const entry = await runPlatformEffect(endpointEntry(endpoint))
  if (!entry) return
  if (entry.type !== 'Socket') {
    throw new Error(`Local Session endpoint is occupied by a non-socket path: ${endpoint}`)
  }
  if (await canConnectToLocalSessionHost(endpoint)) {
    throw new Error(`A Local Session Host is already listening at ${endpoint}`)
  }
  await runPlatformEffect(removeEndpoint(endpoint))
}

export async function secureLocalSessionEndpoint(
  endpoint: string,
  secureUserOnly: WindowsUserOnlySecurity = secureWindowsUserOnly,
) {
  if (isWindowsPipe(endpoint)) {
    await secureUserOnly([{ kind: 'pipe', path: endpoint }])
    return
  }
  await runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.chmod(endpoint, OWNER_SOCKET_MODE)))
}

export async function removeLocalSessionEndpoint(endpoint: string) {
  if (isWindowsPipe(endpoint)) return
  await runPlatformEffect(
    Effect.flatMap(endpointEntry(endpoint), (entry) =>
      entry ? removeEndpoint(endpoint) : Effect.void,
    ),
  )
}
