import { CliError } from '../../cli-error'

/*
 * How `openwaggle update` reaches the release API and its downloads in the standalone build
 * (ADR 0095): over HTTPS only, with every redirect pinned to HTTPS, as `install.sh --server` does
 * with `curl --proto '=https' --proto-redir '=https'`. A loopback `http://` URL is allowed only
 * when the release API itself was overridden with one, which is how the install and update smokes
 * serve a release from the runner. A request that runs out of time fails with the `timeout` kind
 * (exit 7), as the desktop app's download does; any other network failure is `internal` (exit 1),
 * as it is there.
 */

export const DEFAULT_RELEASES_API_URL =
  'https://api.github.com/repos/OpenWaggle/OpenWaggle/releases'
const MAX_REDIRECTS = 10
const MS_PER_SECOND = 1_000
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
/** The host, an optional numeric port, then the path or the end, as `install.sh` matches it. */
const LOOPBACK_HTTP_URL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?(\/.*)?$/u

export type ReleaseFetch = (url: string, init: RequestInit) => Promise<Response>

/** The configured release endpoints and the fetch that reaches them. */
export interface StandaloneReleaseSource {
  readonly fetch: ReleaseFetch
  /** The release list (`OPENWAGGLE_RELEASES_API_URL`, else GitHub's). */
  readonly releasesApiUrl: string
  /** One exact release's metadata (`OPENWAGGLE_RELEASE_API_URL`), which overrides the channel. */
  readonly releaseApiUrl?: string
  readonly allowLoopbackHttp: boolean
}

function isLoopbackHttpUrl(url: string) {
  return LOOPBACK_HTTP_URL.test(url)
}

/**
 * The release source the environment configures, as `install.sh` reads the same variables. An
 * override that is neither HTTPS nor loopback HTTP is refused rather than ignored.
 */
export function standaloneReleaseSource(input: {
  readonly fetch: ReleaseFetch
  readonly releasesApiUrl?: string
  readonly releaseApiUrl?: string
}) {
  const overrides = [input.releasesApiUrl, input.releaseApiUrl].filter(
    (url): url is string => url !== undefined && url !== '',
  )
  for (const url of overrides) {
    if (!url.startsWith('https://') && !isLoopbackHttpUrl(url)) {
      throw new CliError('usage', `Refusing an insecure release API URL: ${url}`)
    }
  }
  return {
    fetch: input.fetch,
    releasesApiUrl: input.releasesApiUrl || DEFAULT_RELEASES_API_URL,
    ...(input.releaseApiUrl ? { releaseApiUrl: input.releaseApiUrl } : {}),
    allowLoopbackHttp: overrides.length > 0 && overrides.every(isLoopbackHttpUrl),
  } satisfies StandaloneReleaseSource
}

function refuseUrl(url: string, previous: string | undefined, source: StandaloneReleaseSource) {
  if (url.startsWith('https://')) return
  if (previous?.startsWith('https://')) {
    throw new CliError('internal', `Refusing a redirect from HTTPS to an insecure URL: ${url}`)
  }
  if (source.allowLoopbackHttp && isLoopbackHttpUrl(url)) return
  throw new CliError('internal', `Refusing to download over an insecure URL: ${url}`)
}

function isAbort(error: unknown) {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
}

/**
 * The CLI error for a request to `url` that failed before it answered or while its body arrived:
 * `timeout` when its time ran out, else `internal` with the network's reason.
 */
export function networkFailure(url: string, error: unknown, timeoutMs: number) {
  if (error instanceof CliError) return error
  if (isAbort(error)) {
    return new CliError(
      'timeout',
      `${url} did not answer within ${String(timeoutMs / MS_PER_SECOND)} seconds.`,
    )
  }
  const detail = error instanceof Error ? error.message : String(error)
  return new CliError('internal', `Could not reach ${url}: ${detail}`)
}

async function followRedirects(
  source: StandaloneReleaseSource,
  url: string,
  init: { readonly signal: AbortSignal; readonly accept?: string },
) {
  let current = url
  let previous: string | undefined
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    refuseUrl(current, previous, source)
    const response = await source.fetch(current, {
      redirect: 'manual',
      signal: init.signal,
      headers: init.accept ? { accept: init.accept } : {},
    })
    if (!REDIRECT_STATUSES.has(response.status)) return response
    const location = response.headers.get('location')
    if (!location) throw new CliError('internal', `${current} redirected without a location.`)
    previous = current
    current = new URL(location, current).toString()
  }
  throw new CliError('internal', `${url} redirected more than ${MAX_REDIRECTS} times.`)
}

/**
 * Fetches a URL following at most `MAX_REDIRECTS` redirects by hand, so each hop is checked: every
 * URL must be HTTPS, or loopback HTTP from a loopback override, and HTTPS never redirects to HTTP.
 * The timeout covers the whole request, including reading its body.
 */
export async function fetchPinned(
  source: StandaloneReleaseSource,
  url: string,
  options: { readonly timeoutMs: number; readonly accept?: string },
) {
  const signal = AbortSignal.timeout(options.timeoutMs)
  try {
    return await followRedirects(source, url, {
      signal,
      ...(options.accept ? { accept: options.accept } : {}),
    })
  } catch (error) {
    throw networkFailure(url, error, options.timeoutMs)
  }
}

/** Fetches `url` through `fetchPinned` and reads its body with `read`, within the same timeout. */
export async function readPinned<T>(
  source: StandaloneReleaseSource,
  url: string,
  options: { readonly timeoutMs: number; readonly accept?: string },
  read: (response: Response) => Promise<T>,
) {
  const response = await fetchPinned(source, url, options)
  try {
    return await read(response)
  } catch (error) {
    throw networkFailure(url, error, options.timeoutMs)
  }
}
