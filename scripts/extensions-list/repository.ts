/**
 * Repository addresses as npm `package.json` `repository`, GitHub and npm provenance write them,
 * turned into one browsable https form, so the list links to it and the job can compare two.
 */
import { isMatching, P } from '@diegogbrisa/ts-match'

export interface RepositoryAddress {
  /** `https://<host>/<path>`, without `.git`, credentials, query or fragment. */
  readonly root: string
  /** Where the list links: the root, or on GitHub the package's folder inside it. */
  readonly browsable: string
  /** Owner and name, when the repository is on GitHub. */
  readonly github?: { readonly owner: string; readonly name: string }
}

const GITHUB_HOST = 'github.com'
const SHORTHAND_HOSTS: Readonly<Record<string, string>> = {
  github: 'github.com',
  gitlab: 'gitlab.com',
  bitbucket: 'bitbucket.org',
}
const SHORTHAND = /^(?:(?<provider>github|gitlab|bitbucket):)?(?<path>[\w.-]+\/[\w./-]+)$/u
const SCP_LIKE = /^(?:[\w.-]+@)?(?<host>[\w.-]+\.[a-z]{2,}):(?<path>[^/].*)$/iu
const REPOSITORY_PROTOCOLS: ReadonlySet<string> = new Set([
  'https:',
  'http:',
  'git:',
  'ssh:',
  'git+https:',
  'git+http:',
  'git+ssh:',
])
const GIT_SUFFIX = /\.git$/u
const SAFE_DIRECTORY_SEGMENT = /^[\w.@+-]+$/u
const MIN_PATH_SEGMENTS = 2

const isRepositoryObject = isMatching({ url: P.string, directory: P.optional(P.string) })

/** Path segments of a repository path, refusing empty, `.` and `..` segments. */
function pathSegments(path: string) {
  const segments = path.replace(GIT_SUFFIX, '').split('/').filter(Boolean)
  if (segments.some((segment) => segment === '.' || segment === '..')) return undefined
  return segments.length >= MIN_PATH_SEGMENTS ? segments : undefined
}

/** Host and path of a form without `://`: npm's shorthand or an scp-like ssh address. */
function shortForm(text: string) {
  const shorthand = SHORTHAND.exec(text)?.groups
  if (shorthand?.path !== undefined) {
    const host = SHORTHAND_HOSTS[shorthand.provider ?? 'github'] ?? GITHUB_HOST
    return { host, path: shorthand.path }
  }
  const scp = SCP_LIKE.exec(text)?.groups
  if (scp?.host !== undefined && scp.path !== undefined) return { host: scp.host, path: scp.path }
  return undefined
}

function hostAndPath(text: string) {
  if (!text.includes('://')) return shortForm(text)
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return undefined
  }
  if (!REPOSITORY_PROTOCOLS.has(url.protocol) || url.hostname === '') return undefined
  // Provenance writes `git+https://github.com/owner/name@refs/heads/main`.
  const path = decodeURIComponent(url.pathname).split('@', 1)[0] ?? ''
  return { host: url.hostname, path }
}

function directoryPath(directory: string | undefined) {
  if (directory === undefined) return undefined
  const segments = directory.split('/').filter((segment) => segment !== '' && segment !== '.')
  if (segments.length === 0) return undefined
  return segments.every((segment) => SAFE_DIRECTORY_SEGMENT.test(segment) && segment !== '..')
    ? segments.join('/')
    : undefined
}

/**
 * A repository address from any of the forms npm accepts (`owner/name`, `github:owner/name`,
 * `git+https://…`, `git@host:owner/name.git`, …), or `undefined` when it names none.
 */
export function repositoryAddress(text: string, directory?: string) {
  const parts = hostAndPath(text.trim())
  if (parts === undefined) return undefined
  const host = parts.host.toLowerCase().replace(/^www\./u, '')
  const segments = pathSegments(parts.path)
  if (segments === undefined) return undefined
  const isGitHub = host === GITHUB_HOST
  const [owner = '', name = ''] = segments
  const root = `https://${host}/${(isGitHub ? [owner, name] : segments).join('/')}`
  const folder = isGitHub ? directoryPath(directory) : undefined
  const address: RepositoryAddress = {
    root,
    browsable: folder === undefined ? root : `${root}/tree/HEAD/${folder}`,
    ...(isGitHub ? { github: { owner, name } } : {}),
  }
  return address
}

/** The address of a `package.json` `repository` field, a string or `{ url, directory }`. */
export function packageRepository(value: unknown) {
  if (typeof value === 'string') return repositoryAddress(value)
  if (isRepositoryObject(value)) return repositoryAddress(value.url, value.directory)
  return undefined
}

/** Whether two roots name the same repository, ignoring case as GitHub and GitLab do. */
export function sameRepository(left: string, right: string) {
  return left.toLowerCase() === right.toLowerCase()
}
