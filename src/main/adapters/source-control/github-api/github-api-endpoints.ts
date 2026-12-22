import { isSourceControlHostName, sourceControlHostKey } from '@shared/types/source-control'

/** Which GitHub product a host runs, which decides where its API lives. */
export type GithubHostKind = 'github.com' | 'ghe.com' | 'enterprise-server'

export interface GithubApiEndpoints {
  readonly host: string
  readonly kind: GithubHostKind
  /** REST base without a trailing slash; a path starting with `/` is appended to it. */
  readonly restBase: string
  readonly graphqlUrl: string
  /** Origin of both URLs: a redirect elsewhere loses the Authorization header. */
  readonly origin: string
}

const DATA_RESIDENCY_SUFFIX = '.ghe.com'

/**
 * Where the API of `host` lives: github.com at `api.github.com`, GitHub Enterprise Cloud with data
 * residency (`<sub>.ghe.com`) at `api.<sub>.ghe.com`, and GitHub Enterprise Server under
 * `/api/v3` and `/api/graphql` of the host itself. A port in `host` is kept. Null for text that
 * is not a host name (`isSourceControlHostName`), so nothing else ever reaches a URL.
 */
export function githubApiEndpoints(host: string) {
  const key = sourceControlHostKey(host)
  if (!isSourceControlHostName(key)) return null
  const [name = '', port] = key.split(':')
  const withPort = (hostname: string) => (port === undefined ? hostname : `${hostname}:${port}`)
  const kind: GithubHostKind = githubHostKind(name)
  const apiAuthority =
    kind === 'enterprise-server'
      ? withPort(name)
      : withPort(`api.${kind === 'ghe.com' ? name : 'github.com'}`)
  if (!URL.canParse(`https://${apiAuthority}`)) return null
  // `URL` drops a default port (`:443`) so the origin compares equal to a redirect's.
  const origin = new URL(`https://${apiAuthority}`).origin
  const endpoints: GithubApiEndpoints =
    kind === 'enterprise-server'
      ? {
          host: key,
          kind,
          restBase: `${origin}/api/v3`,
          graphqlUrl: `${origin}/api/graphql`,
          origin,
        }
      : { host: key, kind, restBase: origin, graphqlUrl: `${origin}/graphql`, origin }
  return endpoints
}

function githubHostKind(name: string) {
  if (name === 'github.com') return 'github.com'
  if (name.endsWith(DATA_RESIDENCY_SUFFIX) && name.length > DATA_RESIDENCY_SUFFIX.length) {
    return 'ghe.com'
  }
  return 'enterprise-server'
}
