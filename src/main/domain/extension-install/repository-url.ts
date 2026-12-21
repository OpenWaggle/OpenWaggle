/**
 * The browsable address of the repository an installed extension lives in (issue #671): every
 * extension links to its repository. Sources name a repository in many forms, the ones npm accepts
 * in package.json `repository` and the clone URLs git accepts; each becomes one https (or http)
 * address a browser opens, or null when it names no web host.
 */

/** npm's `<provider>:<owner>/<repo>` shorthands. */
const PROVIDER_HOSTS: Readonly<Record<string, string>> = {
  github: 'github.com',
  gitlab: 'gitlab.com',
  bitbucket: 'bitbucket.org',
}
const PROVIDER_SHORTHAND = /^(?<provider>[a-z]+):(?<path>[\w.-]+\/[\w.-]+)$/i
/** npm reads a bare `owner/repo` as a GitHub repository. */
const GITHUB_SHORTHAND = /^[\w.-]+\/[\w.-]+$/
const GIST_SHORTHAND = /^gist:(?<id>[\w-]+)$/i
/** `user@host:owner/repo`, git's scp-like ssh form. */
const SCP_LIKE = /^[\w.-]+@(?<host>[^:/\s]+):(?!\/)(?<path>.+)$/
/** Pi's `git:<host>/<owner>/<repo>` and the bare `<host>/<owner>/<repo>` it stands for. */
const HOST_PATH = /^(?<host>[a-z0-9-]+(?:\.[a-z0-9-]+)+)\/(?<path>[^\s]+\/[^\s]+)$/i
const URL_WITH_SCHEME = /^[a-z][\w+.-]*:\/\//i
const WEB_SCHEMES = new Set(['https:', 'http:'])
const GIT_SCHEMES = new Set(['git:', 'ssh:'])

function webAddress(host: string, repositoryPath: string) {
  const path = repositoryPath
    .replace(/[?#].*$/, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
  if (path.length === 0 || host.length === 0) return null
  return `https://${host}/${path}`
}

function fromUrl(value: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (WEB_SCHEMES.has(url.protocol)) {
    const address = webAddress(url.host, url.pathname)
    // A plain http host stays http: it may serve nothing over https.
    return address === null || url.protocol === 'https:'
      ? address
      : address.replace(/^https:/, 'http:')
  }
  // A git or ssh port is not the web server's, so only the host name carries over.
  return GIT_SCHEMES.has(url.protocol) ? webAddress(url.hostname, url.pathname) : null
}

/** `github:owner/repo` and the other providers npm knows; null for one it does not. */
function fromProvider(groups: Readonly<Record<string, string | undefined>>) {
  const host = PROVIDER_HOSTS[(groups.provider ?? '').toLowerCase()]
  return host === undefined || groups.path === undefined ? null : webAddress(host, groups.path)
}

function fromShorthand(value: string) {
  const gistId = GIST_SHORTHAND.exec(value)?.groups?.id
  if (gistId !== undefined) return `https://gist.github.com/${gistId}`
  const provider = PROVIDER_SHORTHAND.exec(value)?.groups
  if (provider !== undefined) return fromProvider(provider)
  if (GITHUB_SHORTHAND.test(value)) return webAddress('github.com', value)
  const hosted = SCP_LIKE.exec(value)?.groups ?? HOST_PATH.exec(value)?.groups
  if (hosted?.host !== undefined && hosted.path !== undefined) {
    return webAddress(hosted.host, hosted.path)
  }
  return null
}

/**
 * The browsable address of a repository named in any of these forms, or null:
 * `https://host/owner/repo(.git)`, `git+https://…`, `git+ssh://git@host/…`, `git://host/…`,
 * `ssh://git@host/…`, `git@host:owner/repo.git`, `git:host/owner/repo`, `host/owner/repo`,
 * `github:owner/repo` (and `gitlab:`, `bitbucket:`, `gist:`), and `owner/repo` for GitHub.
 */
export function browsableRepositoryUrl(raw: string) {
  const value = raw.trim().replace(/^git\+/i, '')
  if (value.length === 0) return null
  if (URL_WITH_SCHEME.test(value)) return fromUrl(value)
  return fromShorthand(value.replace(/^git:/i, ''))
}

/** The browsable address of package.json's `repository`: a string, or an object with a `url`. */
export function packageJsonRepositoryUrl(packageJson: unknown) {
  if (typeof packageJson !== 'object' || packageJson === null) return null
  const repository: unknown = Reflect.get(packageJson, 'repository')
  if (typeof repository === 'string') return browsableRepositoryUrl(repository)
  if (typeof repository !== 'object' || repository === null) return null
  const url: unknown = Reflect.get(repository, 'url')
  return typeof url === 'string' ? browsableRepositoryUrl(url) : null
}
