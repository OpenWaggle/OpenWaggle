import { sharedRemoteHost } from './repository-identity-host'

/**
 * Repository identity (CONTEXT.md, ADR 0080 "Projects first"): which Git repository a project
 * folder is a clone of, so a client can show the folders of one repository on several Environments
 * as one project. A folder name never decides it, and a folder that is not a Git repository has
 * none.
 *
 * - `remote`: the repository's `origin` remote (`identityRemote`), as `normalizeRemoteUrl` writes
 *   it. Clones of the same remote on any Environment share it.
 * - `local`: a repository with no network `origin`, known by its common git directory (the real
 *   path). Its linked worktrees share it with the main checkout, but it means something only on
 *   the Environment that holds it, so it never matches a folder on another Environment.
 *
 * Two identities are compared only through `sameRepository`, never with `===` or a deep equality:
 * a `local` identity carries no Environment, and two Environments can hold a repository at the
 * same path (two copies of one virtual machine).
 */
export type RepositoryIdentity =
  | { readonly kind: 'remote'; readonly remote: string }
  | { readonly kind: 'local'; readonly commonDirectory: string }

/** A remote as `git remote -v` lists it: its name and the URL Git fetches from. */
export interface GitRemote {
  readonly name: string
  readonly url: string
}

/** The schemes Git reaches a remote over the network with, each with its default port. */
const DEFAULT_PORTS = new Map([
  ['ssh', '22'],
  ['git+ssh', '22'],
  ['ssh+git', '22'],
  ['git', '9418'],
  ['http', '80'],
  ['https', '443'],
  ['ftp', '21'],
  ['ftps', '990'],
])
/** `scheme://`, as Git tells a URL from a path or an SCP-like address. */
const URL_SCHEME = /^([a-z][a-z0-9+.-]*):\/\//iu
/** `<transport>::<address>`, a remote helper such as `ext::` or `codecommit::`. */
const REMOTE_HELPER = /^[a-z][a-z0-9+.-]*::/iu
/** `[user@]host:path` with no slash before the colon, which Git reads as SSH; `[::1]` in brackets. */
const SCP_LIKE = /^(?:([^@/]*)@)?(\[[^\]/]+\]|[^:/[\]]+):(.*)$/su
/** An SSH path in a home folder: `~user/path`, or `~/path` in the login's own. */
const HOME_PATH = /^~([^/]*)(?:\/(.*))?$/su
const SSH_SCHEMES = new Set(['ssh', 'git+ssh', 'ssh+git'])
/**
 * Hosted providers whose SSH paths name the same repository as their HTTPS paths: `owner/repo`
 * after the colon of `git@github.com:owner/repo` is not a folder in the login's home there.
 */
const HOSTED_PROVIDERS = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org'])
const TRAILING_GIT = /\.git$/iu
const SLASHES = /\/+/gu
const EDGE_SLASHES = /^\/|\/$/gu
/** The remote a repository is known by when it has one: the name `git clone` gives it. */
const CLONED_REMOTE = 'origin'

/**
 * A URL part with its escapes decoded; a malformed escape is kept as written. The parser escapes
 * a non-ASCII host of an `ssh://` URL, which it does not read as a domain.
 */
function decoded(part: string) {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/** A repository path as one key: single slashes, none at either end, no `.git` at the end. */
function pathKey(path: string) {
  const key = path
    .replace(SLASHES, '/')
    .replace(EDGE_SLASHES, '')
    .replace(TRAILING_GIT, '')
    .replace(EDGE_SLASHES, '')
  return key === '' ? null : key
}

/**
 * `host/path`, with `:port` after the host when the remote names a port other than its default,
 * and `~user@` before it for a path in that user's home folder on the host.
 */
function remoteKey(host: string, port: string, path: string, home: string | null) {
  const pathPart = pathKey(path)
  if (pathPart === null) return null
  const authority = port === '' ? host : `${host}:${port}`
  return home === null ? `${authority}/${pathPart}` : `~${home}@${authority}/${pathPart}`
}

/**
 * The key of an SSH remote. SSH reaches a folder on the host as the login: `/srv/app` is that
 * folder, while `~ana/app` and a path without a leading slash after an SCP colon (`host:app`) are
 * in a home folder, so they keep it as `~ana@host/app`. A path in the login's own home with no
 * login named gives no key: the login comes from each computer's user name or ssh_config. A
 * hosted provider's paths are never in a home folder.
 */
function sshKey(host: string, port: string, login: string, path: string, inHome: boolean) {
  if (HOSTED_PROVIDERS.has(host)) return remoteKey(host, port, path, null)
  const home = HOME_PATH.exec(path)
  if (home !== null) {
    const [, named = '', rest = ''] = home
    const user = named === '' ? login : named
    return user === '' ? null : remoteKey(host, port, rest, user)
  }
  if (!inHome) return remoteKey(host, port, path, null)
  return login === '' ? null : remoteKey(host, port, path, login)
}

function urlKey(remoteUrl: string, scheme: string) {
  const lower = scheme.toLowerCase()
  const defaultPort = DEFAULT_PORTS.get(lower)
  if (defaultPort === undefined) return null
  try {
    const url = new URL(remoteUrl)
    const host = sharedRemoteHost(decoded(url.hostname))
    if (host === null) return null
    // A server answers SSH and HTTPS on their default ports; another port may be another server.
    const port = url.port === defaultPort ? '' : url.port
    const path = decoded(url.pathname)
    if (!SSH_SCHEMES.has(lower)) return remoteKey(host, port, path, null)
    return sshKey(host, port, decoded(url.username), path.replace(EDGE_SLASHES, ''), false)
  } catch {
    return null
  }
}

function scpKey(remoteUrl: string) {
  const [, login = '', rawHost, path] = SCP_LIKE.exec(remoteUrl) ?? []
  // One letter before the colon is a Windows drive (`C:/repo`), which Git reads as a path.
  if (rawHost === undefined || path === undefined || rawHost.length === 1) return null
  const host = sharedRemoteHost(rawHost)
  if (host === null) return null
  return sshKey(host, '', login, path, !path.startsWith('/'))
}

/**
 * One key for every way of writing a network remote: `host/path`, so that
 * `git@GitHub.com:owner/repo.git`, `ssh://git@github.com:22/owner/repo` and
 * `https://user:token@github.com/owner/repo.git/` are all `github.com/owner/repo`.
 *
 * The scheme, user, password, query and fragment are dropped, and so is the port when it is the
 * scheme's default (22 for SSH, 443 for HTTPS); any other port stays as `host:port`, since it may
 * reach another server on the same host. The host is written as the URL parser writes it
 * (lowercase, punycode, every IPv4 form dotted) and the path is decoded, with its surrounding
 * slashes and one `.git` at its end removed. The path keeps its letter case, since a Git server
 * may tell `Repo` from `repo`. An SSH path in a home folder keeps the home (`sshKey`), except on
 * a hosted provider such as GitHub, where `git@github.com:owner/repo` is `github.com/owner/repo`.
 *
 * Null for what names no repository another computer could also clone: a local path, a
 * `file://` URL, a remote helper (`ext::`, `codecommit::`), a host that names another machine on
 * each Environment (`sharedRemoteHost`: `localhost`, a loopback or private address, a single
 * label such as an ssh_config alias) and anything Git would not read as a network address.
 */
function normalizeRemoteUrl(remoteUrl: string) {
  const trimmed = remoteUrl.trim()
  const scheme = URL_SCHEME.exec(trimmed)?.[1]
  if (scheme !== undefined) return urlKey(trimmed, scheme)
  if (REMOTE_HELPER.test(trimmed)) return null
  return scpKey(trimmed)
}

/**
 * The key of the remote a repository is known by: its `origin`, when that is a network remote.
 * Null otherwise, whatever other remotes it has.
 *
 * `origin` is the remote `git clone` names, the one the person cloned from on each computer. No
 * other remote stands in for it: two different projects made from one template both name the
 * template (as `upstream` or any other name), and that must not merge them.
 */
function identityRemote(remotes: readonly GitRemote[]) {
  const origin = remotes.find((remote) => remote.name === CLONED_REMOTE)
  return origin === undefined ? null : normalizeRemoteUrl(origin.url)
}

/**
 * The identity of a repository from its remotes and its common git directory: its `origin`
 * (`identityRemote`), or the common directory when it has no network `origin`.
 */
export function repositoryIdentityOf(remotes: readonly GitRemote[], commonDirectory: string) {
  const remote = identityRemote(remotes)
  const identity: RepositoryIdentity =
    remote === null ? { kind: 'local', commonDirectory } : { kind: 'remote', remote }
  return identity
}

/** A folder's Repository identity (null when it has none) and the Environment it was read on. */
export interface EnvironmentRepositoryIdentity {
  readonly environmentId: string
  readonly identity: RepositoryIdentity | null
}

/**
 * Whether two folders hold the same repository, and so are one project: the same `remote`, or
 * the same `local` common directory on the same Environment. A folder with no identity is never
 * the same as another.
 */
export function sameRepository(a: EnvironmentRepositoryIdentity, b: EnvironmentRepositoryIdentity) {
  const left = a.identity
  const right = b.identity
  if (left === null || right === null) return false
  if (left.kind === 'remote') return right.kind === 'remote' && left.remote === right.remote
  return (
    right.kind === 'local' &&
    a.environmentId === b.environmentId &&
    left.commonDirectory === right.commonDirectory
  )
}
