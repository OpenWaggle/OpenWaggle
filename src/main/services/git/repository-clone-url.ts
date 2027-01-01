import { isSourceControlHostName, sourceControlHostKey } from '@shared/types/source-control'
import { parseRemoteLocation, type RemoteLocation } from '../source-control/remote-location'

/*
 * Strict Git clone URL parser and validator (#702 story 67).
 *
 * Accepts HTTPS (`https://host[:port]/owner/repo[.git]`), SSH URLs
 * (`ssh://[user@]host[:port]/owner/repo[.git]`), and SCP-style SSH remotes
 * (`[user@]host:owner/repo[.git]`) on GitHub, GitLab, TanStack Source, or any unknown Git host.
 * Refuses local paths, `file://`, `ext::` / remote-helper URLs, `http://`, `git://`, leading `-`
 * option flags, control characters, whitespace, backslashes, path traversal (`..`), and embedded
 * credentials. The URL handed to Git is rebuilt from the parsed parts, never the pasted text.
 */

const MAX_URL_LENGTH = 2048
const MAX_CONTROL_CODE = 0x1f
const DEL_CONTROL_CODE = 0x7f
const WHITESPACE_PATTERN = /\s/u
const SCHEME_PREFIX = /^(?<scheme>[a-z][a-z0-9+.-]*):\/\//iu
const SCP_REMOTE = /^(?:(?<user>[^@/\s:]+(?::[^@/\s]*)?)@)?(?<host>[^:/\s]+):(?<path>.+)$/u
const WINDOWS_DRIVE_HOST = /^[a-z]$/iu
const FORBIDDEN_PATH_CHAR = /[?#\\]/u

export interface ParsedCloneUrl {
  readonly normalizedUrl: string
  readonly transport: 'https' | 'ssh'
  readonly host: string
  readonly webAuthority: string
  readonly owner: string | null
  readonly repositoryName: string
  readonly displayName: string
  readonly hasAtOwnerPrefix: boolean
  readonly remoteLocation: RemoteLocation | null
}

export type ParseCloneUrlResult =
  | ({ readonly ok: true } & ParsedCloneUrl)
  | { readonly ok: false; readonly reason: string }

function fail(reason: string) {
  const result: ParseCloneUrlResult = { ok: false, reason }
  return result
}

function hasControlCharacter(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= MAX_CONTROL_CODE || code === DEL_CONTROL_CODE) return true
  }
  return false
}

function isSafeSegment(segment: string) {
  if (segment.length === 0 || segment === '.' || segment === '..') return false
  if (segment.startsWith('-') || FORBIDDEN_PATH_CHAR.test(segment)) return false
  return !hasControlCharacter(segment)
}

const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/iu

/**
 * `new URL` resolves `/a/../b` and `/a/%2e%2e/b` to `/b`, so dot segments, written or percent-
 * encoded, are refused in the text the person typed.
 */
function hasDotSegment(authorityAndPath: string) {
  return authorityAndPath
    .split('/')
    .slice(1)
    .some((segment) => DOT_SEGMENT.test(segment))
}

function decodePathSafe(pathname: string) {
  try {
    return decodeURIComponent(pathname)
  } catch {
    return null
  }
}

function splitAndValidatePath(rawPath: string) {
  if (FORBIDDEN_PATH_CHAR.test(rawPath)) {
    return {
      ok: false as const,
      reason: 'Clone URL cannot contain query strings, fragments, or backslashes.',
    }
  }
  const rawSegments = rawPath
    .replace(/\/+$/u, '')
    .split('/')
    .filter((segment) => segment.length > 0)
  if (rawSegments.length === 0) {
    return { ok: false as const, reason: 'Clone URL must include a repository path.' }
  }
  if (rawSegments.some((segment) => !isSafeSegment(segment))) {
    return { ok: false as const, reason: 'Clone URL contains an invalid or unsafe path segment.' }
  }
  const last = rawSegments.at(-1) ?? ''
  const repositoryName = last.replace(/\.git$/iu, '')
  if (!isSafeSegment(repositoryName)) {
    return { ok: false as const, reason: 'Clone URL must name a valid repository.' }
  }
  const ownerSegments = rawSegments.slice(0, -1)
  const hasAtOwnerPrefix =
    ownerSegments.length === 1 && (ownerSegments[0]?.startsWith('@') ?? false)
  const ownerRaw = ownerSegments.join('/').replace(/^@/u, '')
  const owner = ownerRaw.length > 0 ? ownerRaw : null
  return { ok: true as const, owner, repositoryName, hasAtOwnerPrefix, segments: rawSegments }
}

/** A path segment as a URL writes it; `@` stays, as TanStack Source's `/@owner/repo.git` needs. */
function encodeSegment(segment: string) {
  return encodeURIComponent(segment).replace(/%40/gu, '@')
}

/**
 * A user name OpenSSH can take as a plain word. `%r` in a user's ProxyCommand expands to it, so
 * shell metacharacters, whitespace, control characters and a leading `-` must never reach ssh
 * (CVE-2023-51385 is that class on OpenSSH before 9.6).
 */
const SAFE_SSH_USER = /^(?!-)[A-Za-z0-9._~-]*$/u

/** The user of `ssh://user@host`, once percent-decoded, is a safe plain word (or absent). */
function safeSshUser(username: string) {
  try {
    return SAFE_SSH_USER.test(decodeURIComponent(username))
  } catch {
    return false
  }
}

function buildParsedResult(input: {
  readonly rebuiltUrl: string
  readonly transport: 'https' | 'ssh'
  readonly host: string
  readonly webAuthority: string
  readonly owner: string | null
  readonly repositoryName: string
  readonly hasAtOwnerPrefix: boolean
}) {
  const remoteLocation = parseRemoteLocation(input.rebuiltUrl)
  const owner = remoteLocation?.owner ?? input.owner
  const repositoryName = remoteLocation?.repository ?? input.repositoryName
  const displayName =
    owner !== null ? `${owner}/${repositoryName}` : `${input.host}/${repositoryName}`
  const okResult: ParseCloneUrlResult = {
    ok: true,
    normalizedUrl: input.rebuiltUrl,
    transport: input.transport,
    host: input.host,
    webAuthority: input.webAuthority,
    owner,
    repositoryName,
    displayName,
    hasAtOwnerPrefix: remoteLocation?.hasAtOwnerPrefix ?? input.hasAtOwnerPrefix,
    remoteLocation,
  }
  return okResult
}

const SSH_USER_REFUSAL =
  'The SSH user name may only hold letters, digits, and . _ ~ -, and cannot start with "-".'

function validateParsedUrlFields(parsed: URL, transport: 'https' | 'ssh') {
  if (transport === 'https' && (parsed.username !== '' || parsed.password !== '')) {
    return 'Remove embedded credentials from the HTTPS URL before cloning.'
  }
  if (transport === 'ssh' && parsed.password !== '') {
    return 'Remove embedded passwords from the SSH URL before cloning.'
  }
  if (transport === 'ssh' && !safeSshUser(parsed.username)) {
    return SSH_USER_REFUSAL
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    return 'Remove query parameters or fragments from the clone URL.'
  }
  if (!parsed.hostname) return 'Clone URL must include a hostname.'
  return null
}

function parseUrlOrNull(text: string) {
  try {
    return new URL(text)
  } catch {
    return null
  }
}

function parseSchemeUrl(trimmed: string, scheme: string) {
  const lowerScheme = scheme.toLowerCase()
  if (lowerScheme === 'file') {
    return fail('Local file:// URLs are not supported. Use Add project folder instead.')
  }
  if (lowerScheme !== 'https' && lowerScheme !== 'ssh') {
    return fail('Only HTTPS (https://) and SSH (ssh:// or git@host:owner/repo) URLs are supported.')
  }
  if (hasDotSegment(trimmed.slice(scheme.length + '://'.length))) {
    return fail('Clone URL contains an invalid or unsafe path segment.')
  }
  const parsed = parseUrlOrNull(trimmed)
  if (parsed === null) return fail('Enter a valid HTTPS or SSH Git repository URL.')
  const fieldError = validateParsedUrlFields(parsed, lowerScheme)
  if (fieldError !== null) return fail(fieldError)
  const host = sourceControlHostKey(parsed.hostname)
  const webAuthority = lowerScheme === 'https' ? sourceControlHostKey(parsed.host) : host
  if (!isSourceControlHostName(host) || !isSourceControlHostName(webAuthority)) {
    return fail('Clone URL must use a valid hostname.')
  }
  const decoded = decodePathSafe(parsed.pathname)
  if (decoded === null) return fail('Clone URL contains malformed percent-encoding.')
  const pathParts = splitAndValidatePath(decoded)
  if (!pathParts.ok) return fail(pathParts.reason)
  const { segments, ...rest } = pathParts
  const user = lowerScheme === 'ssh' && parsed.username !== '' ? `${parsed.username}@` : ''
  const port = parsed.port === '' ? '' : `:${parsed.port}`
  const path = segments.map(encodeSegment).join('/')
  return buildParsedResult({
    rebuiltUrl: `${lowerScheme}://${user}${host}${port}/${path}`,
    transport: lowerScheme,
    host,
    webAuthority,
    ...rest,
  })
}

function validateScpGroups(user: string | undefined, host: string, path: string) {
  if (WINDOWS_DRIVE_HOST.test(host)) {
    return 'Local paths cannot be cloned. Use Add project folder instead.'
  }
  if (user?.includes(':')) {
    return 'Remove embedded passwords from the SSH URL before cloning.'
  }
  if (user !== undefined && !SAFE_SSH_USER.test(user)) return SSH_USER_REFUSAL
  if (/^(?:\/\/|-|:)/u.test(path)) return 'Clone URL path is not valid.'
  return null
}

function parseScpUrl(trimmed: string) {
  const groups = SCP_REMOTE.exec(trimmed)?.groups
  const rawHost = groups?.host
  const rawPath = groups?.path
  if (rawHost === undefined || rawPath === undefined) {
    return fail(
      'Enter a valid HTTPS (https://...) or SSH (git@host:owner/repo.git) repository URL.',
    )
  }
  const groupError = validateScpGroups(groups?.user, rawHost, rawPath)
  if (groupError !== null) return fail(groupError)
  const host = sourceControlHostKey(rawHost)
  if (!isSourceControlHostName(host)) return fail('Clone URL must use a valid hostname.')
  const pathParts = splitAndValidatePath(rawPath)
  if (!pathParts.ok) return fail(pathParts.reason)
  const { segments, ...rest } = pathParts
  const user = groups?.user === undefined ? '' : `${groups.user}@`
  return buildParsedResult({
    rebuiltUrl: `${user}${host}:${rawPath.startsWith('/') ? '/' : ''}${segments.join('/')}`,
    transport: 'ssh',
    host,
    webAuthority: host,
    ...rest,
  })
}

/** Validates and parses a user-pasted HTTPS or SSH Git clone URL. */
export function parseCloneUrl(rawUrl: string) {
  const trimmed = rawUrl.trim()
  if (trimmed.length === 0) return fail('Enter a Git repository URL.')
  if (trimmed.length > MAX_URL_LENGTH) return fail('Clone URL is too long.')
  if (trimmed.startsWith('-')) return fail('Clone URL cannot start with "-".')
  if (hasControlCharacter(trimmed) || WHITESPACE_PATTERN.test(trimmed)) {
    return fail('Clone URL cannot contain spaces or control characters.')
  }
  if (trimmed.includes('\\')) return fail('Clone URL cannot contain backslashes.')
  // Git reads `<transport>::<address>` as a remote helper, and its transport name may start with a
  // digit, so `::` is refused wherever it stands.
  if (trimmed.includes('::')) {
    return fail('Git remote helper URLs (such as ext::) are not allowed.')
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../')) {
    return fail('Local paths cannot be cloned. Use Add project folder instead.')
  }
  const scheme = SCHEME_PREFIX.exec(trimmed)?.groups?.scheme
  return scheme !== undefined ? parseSchemeUrl(trimmed, scheme) : parseScpUrl(trimmed)
}

/**
 * Whether an existing local Git remote URL refers to the same repository as `target`, comparing
 * hostname and owner/repository path case-insensitively. The remote is read as the project
 * catalogue reads it, so `https://user@host/...`, `http://` and `git://` remotes match too.
 */
export function isSameCloneUrlRemote(existingRemoteUrl: string, target: ParsedCloneUrl) {
  const existing = parseRemoteLocation(existingRemoteUrl)
  return existing !== null && isSameCloneLocation(existing, target)
}

/** Whether a parsed remote's host, owner and repository name `target`'s, ignoring case. */
export function isSameCloneLocation(
  existing: Pick<RemoteLocation, 'host' | 'owner' | 'repository'>,
  target: ParsedCloneUrl,
) {
  const wanted = target.remoteLocation
  return (
    wanted !== null &&
    existing.host.toLowerCase() === wanted.host.toLowerCase() &&
    existing.owner.toLowerCase() === wanted.owner.toLowerCase() &&
    existing.repository.toLowerCase() === wanted.repository.toLowerCase()
  )
}

/** Fetch URLs listed by `git remote -v`, one per remote. */
export function fetchUrlsFromRemoteListing(stdout: string) {
  const urls: string[] = []
  for (const line of stdout.split('\n')) {
    const groups = /^(?<name>\S+)\t(?<url>.+)\s+\(fetch\)\s*$/u.exec(line.trim())?.groups
    if (groups?.url !== undefined) urls.push(groups.url.trim())
  }
  return urls
}
