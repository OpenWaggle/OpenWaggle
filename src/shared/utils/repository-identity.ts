import { namedGroups } from './regex-named-groups'
import { sharedRemoteHost } from './repository-identity-host'

/**
 * Repository identity (CONTEXT.md, ADR 0080 "Projects first"): which Git repository a project
 * folder is a clone of, so a client can show the folders of one repository on several Environments
 * as one project. A folder name never decides it, and a folder that is not a Git repository has
 * none.
 *
 * - `remote`: the key of the repository's `origin` remote (`identityRemote`), read by a grammar
 *   that fails closed (`normalizeRemoteUrl` states the grammar, the key and its known limit: a
 *   private DNS name or a dotted ssh_config alias still gets one). Clones of the same remote on
 *   any Environment share it.
 * - `local`: a repository whose `origin` is missing or gives no key, known by its common git
 *   directory (the real path). Its linked worktrees share it with the main checkout, but it means
 *   something only on the Environment that holds it.
 *
 * Two identities are compared only through `sameRepository`, never with `===` or a deep equality:
 * a `local` identity carries no Environment, and two Environments can hold a repository at the
 * same path (two copies of one virtual machine).
 */
export type RepositoryIdentity =
  | { readonly kind: 'remote'; readonly remote: string }
  | { readonly kind: 'local'; readonly commonDirectory: string }

/** A remote: its name and the URL Git fetches from, `insteadOf` applied. */
export interface GitRemote {
  readonly name: string
  readonly url: string
}

/**
 * The URL schemes a key is read from, lowercase as Git requires, each with its transport family
 * and default port. On a self-hosted server an HTTP path is a route the server's router reads and
 * an SSH path a folder on its disk, so the same path in two families may be two repositories; an
 * SCP-like remote is in the `ssh` family.
 */
const URL_SCHEMES = new Map([
  ['https', { family: 'http', defaultPort: '443' }],
  ['http', { family: 'http', defaultPort: '80' }],
  ['ssh', { family: 'ssh', defaultPort: '22' }],
  ['git+ssh', { family: 'ssh', defaultPort: '22' }],
  ['ssh+git', { family: 'ssh', defaultPort: '22' }],
  ['git', { family: 'git', defaultPort: '9418' }],
])
const SSH_FAMILY = 'ssh'
/**
 * A user, login or path segment: letters, digits, `.`, `_` and `-`, not starting with `-`, which
 * ssh would read as an option.
 */
const NAME = '[A-Za-z0-9._][A-Za-z0-9._-]*'
/**
 * A host name of letters, digits, dots and hyphens (not first), or an IPv6 address in brackets,
 * which has a colon: `[8.8.8.8]` and `[add.bee]` are neither.
 */
const HOST = String.raw`\[[0-9A-Fa-f.]*:[0-9A-Fa-f:.]*\]|[A-Za-z0-9.][A-Za-z0-9.-]*`
/**
 * `<scheme>://[<user>@]<host>[:<port>]/<path>`. A host is a name of letters, digits, dots and
 * hyphens, or an IPv6 address in brackets; a port is digits.
 */
const URL_REMOTE = new RegExp(
  `^(?<scheme>[a-z+]+)://(?:(?<user>${NAME})@)?(?<host>${HOST})(?::(?<port>\\d+))?/(?<path>.*)$`,
  'u',
)
/**
 * `<login>@<host>:<path>`, which Git splits at its first colon: the login and the host hold no
 * colon (but a bracketed IPv6 host), so that colon is the one before the path.
 */
const SCP_REMOTE = new RegExp(`^(?<login>${NAME})@(?<host>${HOST}):(?<path>.*)$`, 'u')
/** A path segment, as `NAME`; `.` and `..` are refused besides. */
const SEGMENT = new RegExp(`^${NAME}$`, 'u')
const RELATIVE_SEGMENTS = new Set(['.', '..'])
/** A home folder as an SSH path's first segment: `~` (the login's) or `~<login>`. */
const HOME_SEGMENT = new RegExp(`^~(?<login>(?:${NAME})?)$`, 'u')
/**
 * The `.git` the hosted providers accept after a repository's name, lowercase only. It is
 * dropped there alone: a self-hosted server may hold `app` and `app.git` as two repositories.
 */
const TRAILING_GIT = /\.git$/u
/**
 * Hosted providers whose SSH paths name the same repository as their HTTPS paths: `owner/repo`
 * after the colon of `git@github.com:owner/repo` is not a folder in the login's home there.
 */
const HOSTED_PROVIDERS = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org'])

/**
 * Whether a remote's server is a hosted provider: one of `HOSTED_PROVIDERS` on its scheme's
 * default port (`port` is '' once a default port is dropped). The same name on another port may
 * be any server, so it is keyed as a self-hosted one.
 */
function isHostedProvider(host: string, port: string) {
  return port === '' && HOSTED_PROVIDERS.has(host)
}
/** The remote a repository is known by when it has one: the name `git clone` gives it. */
const CLONED_REMOTE = 'origin'

/**
 * The segments of a path with no leading slash: one or more segments joined by single slashes,
 * with one trailing slash allowed; null for anything else, `.` and `..` included.
 */
function pathSegments(path: string) {
  const segments = (path.endsWith('/') ? path.slice(0, -1) : path).split('/')
  const valid = segments.every(
    (segment) => SEGMENT.test(segment) && !RELATIVE_SEGMENTS.has(segment),
  )
  return valid ? segments : null
}

/**
 * `host/path`, with `:port` after the host when the remote names a port other than its default,
 * and `~login@` before it for a path in that login's home folder. On a hosted provider
 * (`isHostedProvider`: its name on the default port) one `.git` at the end of the path is
 * dropped; anywhere, null when that would leave nothing of the last segment, or `.` or `..`.
 * Everywhere else, a hosted name on another port included, the transport family comes first
 * (`ssh:host:port/path`, `http:host/path`, `git:host/path`), which no hosted key starts with.
 */
function remoteKey(
  family: string,
  host: string,
  port: string,
  segments: readonly string[],
  home: string | null,
) {
  const name = segments.at(-1) ?? ''
  const bare = name.replace(TRAILING_GIT, '')
  if (bare === '' || RELATIVE_SEGMENTS.has(bare)) return null
  const hosted = isHostedProvider(host, port)
  const path = [...segments.slice(0, -1), hosted ? bare : name].join('/')
  const authority = port === '' ? host : `${host}:${port}`
  const key = home === null ? `${authority}/${path}` : `~${home}@${authority}/${path}`
  return hosted ? key : `${family}:${key}`
}

/** Whether an SSH path's first segment may name a home folder, and whether the path is in one. */
interface SshPathPlace {
  readonly homeAllowed: boolean
  readonly inHome: boolean
}

/**
 * The key of an SSH path given without its leading slash. A first segment `~` or `~ana` names a
 * home folder where `homeAllowed`, and an SCP-like path without a leading `/` is in the login's
 * (`inHome`). A home path keeps its home as `~ana@host/path`, and gives no key when no login is
 * named, since the login then comes from each computer's user name or ssh_config. A hosted
 * provider's paths (`isHostedProvider`) are never in a home folder, and a `~` there gives no key.
 */
function sshPathKey(host: string, port: string, login: string, path: string, place: SshPathPlace) {
  const slash = path.indexOf('/')
  const first = slash === -1 ? path : path.slice(0, slash)
  const home = place.homeAllowed ? namedGroups(HOME_SEGMENT.exec(first), ['login']) : null
  if (home !== null) {
    const rest = slash === -1 ? null : pathSegments(path.slice(slash + 1))
    const user = home.login || login
    if (rest === null || user === '' || isHostedProvider(host, port)) return null
    return remoteKey(SSH_FAMILY, host, port, rest, user)
  }
  const segments = pathSegments(path)
  if (segments === null) return null
  if (isHostedProvider(host, port) || !place.inHome) {
    return remoteKey(SSH_FAMILY, host, port, segments, null)
  }
  return login === '' ? null : remoteKey(SSH_FAMILY, host, port, segments, login)
}

function urlKey(remote: string) {
  const parts = namedGroups(URL_REMOTE.exec(remote), ['scheme', 'user', 'host', 'port', 'path'])
  const scheme = URL_SCHEMES.get(parts?.scheme ?? '')
  if (parts === null || scheme === undefined) return null
  const host = sharedRemoteHost(parts.host ?? '')
  if (host === null) return null
  // A server answers SSH and HTTPS on their default ports; another port may be another server.
  const port = parts.port === undefined || parts.port === scheme.defaultPort ? '' : parts.port
  const path = parts.path ?? ''
  if (scheme.family === SSH_FAMILY) {
    return sshPathKey(host, port, parts.user ?? '', path, { homeAllowed: true, inHome: false })
  }
  const segments = pathSegments(path)
  return segments === null ? null : remoteKey(scheme.family, host, port, segments, null)
}

function scpKey(remote: string) {
  const parts = namedGroups(SCP_REMOTE.exec(remote), ['login', 'host', 'path'])
  const host = sharedRemoteHost(parts?.host ?? '')
  if (parts === null || host === null) return null
  const path = parts.path ?? ''
  // A path from the root (`host:/srv/app`) names no home folder, so `host:/~ana/app` gives none.
  const absolute = path.startsWith('/')
  const place = { homeAllowed: !absolute, inHome: !absolute }
  return sshPathKey(host, '', parts.login ?? '', absolute ? path.slice(1) : path, place)
}

/**
 * One key for a remote in a plain, canonical form, and none for anything else: the rule fails
 * closed, so a remote this cannot read for sure never merges two repositories. It reads the
 * remote exactly as Git does, before any URL parser rewrites it, and accepts only:
 *
 * - `<scheme>://[<user>@]<host>[:<port>]/<path>`, the scheme lowercase and one of `https`,
 *   `http`, `ssh`, `git+ssh`, `ssh+git` and `git`, the port digits;
 * - `<login>@<host>:<path>` (SCP-like), split at its first colon as Git splits it.
 *
 * A user, login or path segment is letters, digits, `.`, `_` and `-`, and never starts with `-`,
 * which ssh would read as an option. The host is a name of letters, digits, `.` and `-`, not
 * starting with `-`, or an IPv6 address in brackets (with a colon), and must name one machine
 * from every Environment (`sharedRemoteHost`). The path is one or more segments joined by single
 * slashes, none `.` or `..`, with one trailing slash allowed. An SCP-like path may start with
 * `/`. Over SSH the first segment may be `~` or `~<login>`, a home folder, but never after a
 * leading `/`. No `%`, `?`, `#`, `\`, `+`, space, control character or other character is
 * accepted anywhere.
 *
 * The key is `<family>:host[:port]/path`. The family is the transport's (`URL_SCHEMES`): `http`
 * for `http` and `https`, `ssh` for `ssh`, `git+ssh`, `ssh+git` and SCP-like remotes, and `git`
 * for `git`. On a self-hosted server an HTTP path is a route and an SSH path a folder, so the
 * same path in two families stays two repositories. On github.com, gitlab.com, bitbucket.org and
 * codeberg.org, where they are one, the key is `host/path` with no family; it starts with the host
 * name and a family key with `http:`, `ssh:` or `git:`, so the two never meet. A provider counts
 * only on its scheme's default port: `https://github.com:8443/o/app` may be any server, so it is
 * keyed as a self-hosted one (`http:github.com:8443/o/app`, `.git` kept).
 *
 * - The scheme and user are dropped.
 * - The port is dropped when it is the scheme's default: 443 for `https`, 80 for `http`, 22 for
 *   the SSH schemes and 9418 for `git`. Any other port stays, `http://h:443` included, and makes
 *   a hosted provider's name a self-hosted server.
 * - The host is written as the URL parser writes it: lowercase, every IPv4 form dotted, and an
 *   IPv6 address compressed (`[2606:4700:0:0:0:0:0:7]` is `[2606:4700::7]`).
 * - On github.com, gitlab.com, bitbucket.org and codeberg.org one lowercase `.git` at the end
 *   of the path is dropped: each serves `owner/app` and `owner/app.git` as one repository. Off
 *   them `.git` stays. A self-hosted server may hold `app` and `app.git` as two repositories
 *   (Git answers `app` with `app.git` only when no `app` is there), so merging the two names
 *   could merge two repositories, and keeping them apart at worst misses a merge. A last segment
 *   that is only `.git`, or that would be `.` or `..` without it, gives no key anywhere. `.GIT`
 *   is never dropped: a case-sensitive server may hold it as another repository.
 * - The path keeps its letter case, since a Git server may tell `Repo` from `repo`.
 * - An SSH path in a home folder keeps the home as `ssh:~login@host/path`, and an SCP-like path
 *   without a leading `/` is in the login's home. A home with no login named gives no key, since
 *   the login then comes from each computer's user name or ssh_config. The hosted providers have
 *   no home folders: `git@github.com:owner/repo` is `github.com/owner/repo`, and a `~` there gives
 *   no key.
 *
 * Known limit: a host is judged by its name alone. A private DNS name (`code.intra`) or a dotted
 * ssh_config alias (`github.com-work`) that names different machines on different Environments
 * still gets an identity, and two unrelated repositories behind it can share a key.
 */
function normalizeRemoteUrl(remote: string) {
  return remote.includes('://') ? urlKey(remote) : scpKey(remote)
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
