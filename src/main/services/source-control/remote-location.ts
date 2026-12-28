import { namedGroups } from '@shared/utils/regex-named-groups'
import { isSourceControlHostName, sourceControlHostKey } from '@shared/types/source-control'

/** Where a Git remote points, as OpenWaggle needs it to address the provider. */
export interface RemoteLocation {
  readonly host: string
  /** Hostname plus a non-default port, as the provider's web and API addresses use it. */
  readonly webAuthority: string
  readonly sshTransport: boolean
  /** The server address exactly as the remote names it, including any SSH or HTTPS port. */
  readonly authority: string
  readonly owner: string
  readonly repository: string
  /** True when the remote used TanStack Source's single-segment `@owner/repo` path shape. */
  readonly hasAtOwnerPrefix: boolean
}

const SCP_REMOTE = /^(?:[^@/\s]+@)?(?<host>[^:/\s]+):(?<path>[^/].*)$/u
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//iu
const WINDOWS_DRIVE = /^[a-z]$/iu
const NETWORK_SCHEMES = new Set(['http:', 'https:', 'ssh:', 'git:', 'git+ssh:', 'ssh+git:'])

/**
 * TanStack Source puts `@` before the owner (`/@owner/repo.git`). Neither a GitHub owner nor a
 * GitLab group starts with `@`, so the owner is kept without it while `hasAtOwnerPrefix` records
 * the shape for offline provider resolution.
 */
function splitRepositoryPath(rawPath: string) {
  const segments = rawPath
    .replace(/\.git\/?$/u, '')
    .split('/')
    .filter(Boolean)
  const repository = segments.at(-1)
  const ownerSegments = segments.slice(0, -1)
  const hasAtOwnerPrefix =
    ownerSegments.length === 1 && (ownerSegments[0]?.startsWith('@') ?? false)
  const owner = ownerSegments.join('/').replace(/^@/u, '')
  return repository && owner ? { owner, repository, hasAtOwnerPrefix } : null
}

/** `user@host:owner/repo`; a single-letter host is a Windows drive, not a remote. */
function parseScpRemote(remoteUrl: string) {
  const scp = namedGroups(SCP_REMOTE.exec(remoteUrl), ['host', 'path'])
  const host = scp?.host
  const path = scp?.path ? splitRepositoryPath(scp.path) : null
  if (!host || !path || WINDOWS_DRIVE.test(host)) return null
  const key = sourceControlHostKey(host)
  if (!isSourceControlHostName(key)) return null
  const location: RemoteLocation | null = {
    host: key,
    webAuthority: key,
    sshTransport: true,
    authority: key,
    ...path,
  }
  return location
}

function parseUrl(value: string) {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

/** A URL path with its escapes decoded; a malformed escape is kept as written. */
function decodedPath(pathname: string) {
  try {
    return decodeURIComponent(pathname)
  } catch {
    return pathname
  }
}

function parseUrlRemote(remoteUrl: string) {
  const url = parseUrl(remoteUrl)
  if (!url || !NETWORK_SCHEMES.has(url.protocol.toLowerCase()) || !url.hostname) return null
  const path = splitRepositoryPath(decodedPath(url.pathname))
  if (!path) return null
  const http = url.protocol === 'http:' || url.protocol === 'https:'
  const host = sourceControlHostKey(url.hostname)
  const webAuthority = http ? sourceControlHostKey(url.host) : host
  // Only plain hostnames ever reach a CLI argument, a settings key, or a terminal command.
  if (!isSourceControlHostName(host) || !isSourceControlHostName(webAuthority)) return null
  const location: RemoteLocation | null = {
    host,
    webAuthority,
    sshTransport: !http && url.protocol !== 'git:',
    authority: sourceControlHostKey(url.host),
    ...path,
  }
  return location
}

/**
 * Host, owner, and repository from an SCP-style or URL Git remote; null for local paths and for
 * any host that is not a plain hostname (ADR 0048).
 */
export function parseRemoteLocation(remoteUrl: string) {
  const trimmed = remoteUrl.trim()
  const location: RemoteLocation | null = URL_SCHEME.test(trimmed)
    ? parseUrlRemote(trimmed)
    : parseScpRemote(trimmed)
  return location
}
