import type {
  LinkedChangeRequestIdentity,
  LinkedChangeRequestProviderId,
  LinkedChangeRequestTarget,
} from '../types/linked-change-request'

/**
 * Whether a host is a GitHub host. `/owner/repo/pull/12` is GitHub's shape, but other forges use
 * it too, so a host the person did not decide is not recorded as GitHub.
 */
export type GitHubHostTest = (host: string) => boolean

/** Bare lowercase hostname without any trailing `:port`, matching per-host provider keys. */
export function sourceControlHostName(host: string) {
  const key = host.trim().toLowerCase()
  const colon = key.lastIndexOf(':')
  if (colon === -1) return key
  const port = key.slice(colon + 1)
  return /^\d+$/u.test(port) ? key.slice(0, colon) : key
}

/** github.com and GitHub Enterprise Cloud with data residency (`*.ghe.com`): GitHub by name. */
export const isKnownGitHubHost: GitHubHostTest = (host) =>
  host === 'github.com' || host.endsWith('.ghe.com')

/**
 * For a URL a GitHub driver or `gh` itself answered with: the host is GitHub because GitHub
 * answered from it.
 */
export const answeredByGitHub: GitHubHostTest = () => true

/**
 * Whether a provider's owner and repository names ignore case: GitHub's and TanStack Source's do
 * (`/Acme/App` and `/acme/app` are one repository), GitLab's do not.
 */
export function foldsNameCase(provider: LinkedChangeRequestProviderId | null) {
  return provider === 'github' || provider === 'tanstack-source'
}

/** Paths of a change request, by provider. Anything after the number (`/files`) is ignored. */
const TANSTACK_SOURCE_PATH = /^\/@([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/.*)?$/u
const GITHUB_PATH = /^\/([^/@][^/]*)\/([^/]+)\/pull\/(\d+)(?:\/.*)?$/u
/** A GitLab namespace may nest groups: `/group/subgroup/project/-/merge_requests/7`. */
const GITLAB_PATH = /^\/((?:[^/]+\/)*[^/]+)\/([^/]+)\/-\/merge_requests\/(\d+)(?:\/.*)?$/u

const WEB_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:'])

interface PathShape {
  readonly provider: LinkedChangeRequestProviderId
  readonly pattern: RegExp
  readonly canonicalPath: (owner: string, repository: string, number: number) => string
}

/**
 * A repository's path on its provider's website: TanStack Source puts an `@` before the owner
 * (`/@owner/repo`), GitHub and GitLab do not.
 */
export function repositoryWebPath(repository: {
  readonly provider: LinkedChangeRequestProviderId
  readonly owner: string
  readonly repository: string
}) {
  const at = repository.provider === 'tanstack-source' ? '@' : ''
  return `/${at}${repository.owner}/${repository.repository}`
}

const PATH_SHAPES: readonly PathShape[] = [
  {
    provider: 'tanstack-source',
    pattern: TANSTACK_SOURCE_PATH,
    canonicalPath: (owner, repository, number) => `/@${owner}/${repository}/pull/${number}`,
  },
  {
    provider: 'gitlab',
    pattern: GITLAB_PATH,
    canonicalPath: (owner, repository, number) =>
      `/${owner}/${repository}/-/merge_requests/${number}`,
  },
  {
    provider: 'github',
    pattern: GITHUB_PATH,
    canonicalPath: (owner, repository, number) => `/${owner}/${repository}/pull/${number}`,
  },
]

/** The web address of request `number` of `repository`, in its provider's canonical shape. */
export function changeRequestWebUrl(
  repository: {
    readonly provider: LinkedChangeRequestProviderId
    readonly host: string
    readonly owner: string
    readonly repository: string
  },
  number: number,
) {
  const shape = PATH_SHAPES.find((entry) => entry.provider === repository.provider)
  const path = shape?.canonicalPath(repository.owner, repository.repository, number) ?? ''
  return `https://${repository.host}${path}`
}

/** A web URL OpenWaggle may store: http(s), with a host and no credentials in it. */
export function webUrl(raw: string) {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (!WEB_PROTOCOLS.has(url.protocol) || url.host.length === 0) return null
  if (url.username.length > 0 || url.password.length > 0) return null
  return url
}

export function decodedSegment(segment: string) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

/** The provider whose path shape the URL has, whatever its host; null for any other path. */
function pathShapeOf(pathname: string) {
  return PATH_SHAPES.find((shape) => shape.pattern.test(pathname))?.provider ?? null
}

/**
 * The change request a URL names, by the shape of its path: GitHub (`/owner/repo/pull/12`),
 * GitLab (`/group/sub/repo/-/merge_requests/12`) and TanStack Source (`/@owner/repo/pull/12`).
 * The URL comes back canonical, without what follows the number. A GitHub-shaped URL on a host
 * `isGitHubHost` does not accept keeps its repository and number but no provider. Null for any
 * other URL.
 */
export function parseChangeRequestUrl(
  raw: string,
  isGitHubHost: GitHubHostTest = isKnownGitHubHost,
) {
  const url = webUrl(raw)
  if (!url) return null
  for (const shape of PATH_SHAPES) {
    const [, rawOwner, rawRepository, rawNumber] = shape.pattern.exec(url.pathname) ?? []
    if (rawOwner === undefined || rawRepository === undefined || rawNumber === undefined) continue
    const owner = decodedSegment(rawOwner)
    const repository = decodedSegment(rawRepository)
    const number = Number(rawNumber)
    if (!owner || !repository || !Number.isSafeInteger(number) || number < 1) return null
    const host = url.host.toLowerCase()
    const identity: LinkedChangeRequestIdentity = {
      provider: shape.provider === 'github' && !isGitHubHost(host) ? null : shape.provider,
      host,
      owner,
      repository,
      number,
      url: `${url.protocol}//${url.host.toLowerCase()}${shape.canonicalPath(rawOwner, rawRepository, number)}`,
    }
    return identity
  }
  return null
}

/**
 * The identity a URL gives a link: the parsed request, or, on a host whose shape OpenWaggle does
 * not know, a plain link holding the URL and its host. A plain link drops its query and fragment,
 * so a pasted `?access_token=` is never stored or logged. Null when the text is not a web URL.
 */
export function linkedChangeRequestIdentityFromUrl(
  raw: string,
  isGitHubHost: GitHubHostTest = isKnownGitHubHost,
) {
  const parsed = parseChangeRequestUrl(raw, isGitHubHost)
  if (parsed) return parsed
  const url = webUrl(raw)
  if (!url) return null
  url.hash = ''
  url.search = ''
  const identity: LinkedChangeRequestIdentity = {
    provider: null,
    host: url.host.toLowerCase(),
    owner: null,
    repository: null,
    number: null,
    url: url.href.replace(/\/+$/u, ''),
  }
  return identity
}

/**
 * The identity of a link target, always read from its URL: an identity a caller supplies is never
 * stored as given, so its fields, its key and its URL cannot disagree, and a URL that is not a web
 * address is refused whatever came with it.
 */
export function linkedChangeRequestIdentityOf(
  target: LinkedChangeRequestTarget,
  isGitHubHost: GitHubHostTest = isKnownGitHubHost,
) {
  return linkedChangeRequestIdentityFromUrl(target.url, isGitHubHost)
}

/**
 * The key one request has in every Session it is linked to. A request whose URL has a known shape
 * is keyed by that shape, host, repository and number, whatever URL form it came in and whether or
 * not its host was accepted as a provider's; a plain link by its URL. A GitHub or TanStack Source
 * key is lower-cased, since their names ignore case ({@link foldsNameCase}); a GitLab key is not.
 * Migration 106 lower-cased the TanStack Source keys stored before.
 */
export function linkedChangeRequestKey(identity: LinkedChangeRequestIdentity) {
  const { host, owner, repository, number } = identity
  const shape = pathShapeOf(webUrl(identity.url)?.pathname ?? '')
  if (shape !== null && host !== null && owner !== null && repository !== null && number !== null) {
    const key = `${shape}:${host}/${owner}/${repository}#${number}`
    return foldsNameCase(shape) ? key.toLowerCase() : key
  }
  return `url:${identity.url}`
}
