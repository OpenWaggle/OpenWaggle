import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { sha256Hasher } from '../platform/hashing'
import { CliError } from '../../cli-error'
import type { UpdateChannel } from '@shared/types/update-channel'
import { isReleaseVersion, newestEligibleRelease } from '../../release-versions'
import {
  RELEASE_CHECKSUMS_ASSET_NAME,
  standaloneHostTarballFileName,
} from './standalone-host-names'

/*
 * Where `openwaggle update` reads standalone Host releases from, and how it downloads them
 * (ADR 0095): over HTTPS only, with every redirect pinned to HTTPS, as `install.sh --server` does
 * with `curl --proto '=https' --proto-redir '=https'`. A loopback `http://` URL is allowed only
 * when the release API itself was overridden with one, which is how the install and update smokes
 * serve a release from the runner.
 */

export const DEFAULT_RELEASES_API_URL =
  'https://api.github.com/repos/OpenWaggle/OpenWaggle/releases'
const RELEASES_PER_PAGE = 100
const MAX_RELEASE_PAGES = 100
const MAX_REDIRECTS = 10
const MS_PER_SECOND = 1_000
const SECONDS_PER_MINUTE = 60
const METADATA_TIMEOUT_MS = 30 * MS_PER_SECOND
const DOWNLOAD_TIMEOUT_MS = 15 * SECONDS_PER_MINUTE * MS_PER_SECOND
const HTTP_NOT_FOUND = 404
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const DOWNLOAD_FILE_MODE = 0o600
/** The host, an optional numeric port, then the path or the end, as `install.sh` matches it. */
const LOOPBACK_HTTP_URL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?(\/.*)?$/u

export type ReleaseFetch = (url: string, init: RequestInit) => Promise<Response>

/** One downloadable file of a release. */
export interface StandaloneReleaseAsset {
  readonly name: string
  readonly url: string
}

export interface StandaloneRelease {
  readonly tag: string
  /** The tag without its `v`, as the tarball and its install folder name it. */
  readonly version: string
  readonly assets: readonly StandaloneReleaseAsset[]
}

/** The configured release endpoints and the fetch that reaches them. */
export interface StandaloneReleaseSource {
  readonly fetch: ReleaseFetch
  /** The release list (`OPENWAGGLE_RELEASES_API_URL`, else GitHub's). */
  readonly releasesApiUrl: string
  /** One exact release's metadata (`OPENWAGGLE_RELEASE_API_URL`), which overrides the channel. */
  readonly releaseApiUrl?: string
  readonly allowLoopbackHttp: boolean
}

/** A downloaded release file and the SHA-256 of the bytes written to it. */
export interface DownloadedReleaseAsset {
  readonly name: string
  readonly path: string
  readonly sha256: string
}

function asError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

export function isLoopbackHttpUrl(url: string) {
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

/**
 * Fetches a URL following at most `MAX_REDIRECTS` redirects by hand, so each hop is checked: every
 * URL must be HTTPS, or loopback HTTP from a loopback override, and HTTPS never redirects to HTTP.
 */
export async function fetchPinned(
  source: StandaloneReleaseSource,
  url: string,
  options: { readonly timeoutMs: number; readonly accept?: string },
) {
  const signal = AbortSignal.timeout(options.timeoutMs)
  let current = url
  let previous: string | undefined
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    refuseUrl(current, previous, source)
    const response = await source.fetch(current, {
      redirect: 'manual',
      signal,
      headers: options.accept ? { accept: options.accept } : {},
    })
    if (!REDIRECT_STATUSES.has(response.status)) return response
    const location = response.headers.get('location')
    if (!location) throw new CliError('internal', `${current} redirected without a location.`)
    previous = current
    current = new URL(location, current).toString()
  }
  throw new CliError('internal', `${url} redirected more than ${MAX_REDIRECTS} times.`)
}

async function fetchJson(source: StandaloneReleaseSource, url: string, missing: string) {
  const response = await fetchPinned(source, url, {
    timeoutMs: METADATA_TIMEOUT_MS,
    accept: 'application/vnd.github+json',
  })
  if (response.status === HTTP_NOT_FOUND) throw new CliError('not_found', missing)
  // A rate limit or server error is not a missing release.
  if (!response.ok) {
    throw new CliError('internal', `Reading ${url} failed with HTTP ${response.status}.`)
  }
  const body: unknown = await response.json()
  return body
}

/** Reads a small text asset, such as `SHA256SUMS.txt`, through the same pinned fetch. */
export async function fetchReleaseText(source: StandaloneReleaseSource, url: string) {
  const response = await fetchPinned(source, url, { timeoutMs: METADATA_TIMEOUT_MS })
  if (!response.ok) {
    throw new CliError('internal', `Downloading ${url} failed with HTTP ${response.status}.`)
  }
  return response.text()
}

function stringField(value: object, key: string) {
  const field: unknown = Reflect.get(value, key)
  return typeof field === 'string' ? field : undefined
}

function decodeAssets(listed: readonly unknown[]) {
  const decoded: StandaloneReleaseAsset[] = []
  for (const asset of listed) {
    if (typeof asset !== 'object' || asset === null) continue
    const url = stringField(asset, 'browser_download_url')
    if (!url) continue
    // A release list from GitHub names each asset; install.sh's loopback fixtures only give URLs.
    const name = stringField(asset, 'name') ?? url.slice(url.lastIndexOf('/') + 1)
    // A download is written under its name, so a name must not be a path.
    if (name === '' || name.includes('/') || name === '.' || name === '..') continue
    decoded.push({ name, url })
  }
  return decoded
}

/**
 * A release from GitHub's release JSON: undefined when it is not one, and an `invalidTag` when
 * its tag is not a release version. The version names a folder in the Host root and the `current`
 * link, so a tag such as `v../..` must never become one.
 */
function decodeRelease(value: unknown) {
  if (typeof value !== 'object' || value === null) return undefined
  const tag = stringField(value, 'tag_name')
  const assets: unknown = Reflect.get(value, 'assets')
  if (!tag || !Array.isArray(assets)) return undefined
  const version = tag.replace(/^v/u, '')
  if (!isReleaseVersion(version)) return { invalidTag: tag, release: undefined }
  const release: StandaloneRelease = { tag, version, assets: decodeAssets(assets) }
  return { invalidTag: undefined, release }
}

function decodeReleaseOrThrow(value: unknown, url: string) {
  const decoded = decodeRelease(value)
  if (decoded?.release) return decoded.release
  if (decoded === undefined) {
    throw new CliError('internal', `${url} did not answer with a release.`)
  }
  throw new CliError(
    'internal',
    `${url} answered with the release tag ${JSON.stringify(decoded.invalidTag)}, which is not an OpenWaggle release version. Nothing was installed.`,
  )
}

function pageUrl(base: string, page: number) {
  const separator = base.includes('?') ? '&' : '?'
  return `${base}${separator}per_page=${RELEASES_PER_PAGE}&page=${page}`
}

async function fetchAllReleases(source: StandaloneReleaseSource) {
  const releases: StandaloneRelease[] = []
  for (let page = 1; page <= MAX_RELEASE_PAGES; page += 1) {
    const url = pageUrl(source.releasesApiUrl, page)
    const body = await fetchJson(source, url, 'OpenWaggle could not list its releases.')
    if (!Array.isArray(body)) throw new CliError('internal', `${url} did not answer with a list.`)
    const entries: readonly unknown[] = body
    for (const entry of entries) {
      const release = decodeRelease(entry)?.release
      if (release) releases.push(release)
    }
    if (entries.length < RELEASES_PER_PAGE) return releases
  }
  throw new CliError('internal', `OpenWaggle release history exceeds ${MAX_RELEASE_PAGES} pages.`)
}

export function releaseAsset(release: StandaloneRelease, name: string) {
  return release.assets.find((asset) => asset.name === name)
}

export function tarballAssetName(release: StandaloneRelease, arch: string) {
  return standaloneHostTarballFileName(release.version, arch)
}

/**
 * The newest release the channel receives that already publishes this architecture's tarball, or
 * the one release `OPENWAGGLE_RELEASE_API_URL` names, as `install.sh` reads it.
 */
export async function findChannelRelease(
  source: StandaloneReleaseSource,
  channel: UpdateChannel,
  arch: string,
) {
  if (source.releaseApiUrl) return findOverriddenRelease(source, source.releaseApiUrl)
  const releases = await fetchAllReleases(source)
  return newestEligibleRelease(
    releases.map((release) => ({ ...release, tag_name: release.tag })),
    channel,
    (release) => releaseAsset(release, tarballAssetName(release, arch)) !== undefined,
  )
}

async function findOverriddenRelease(source: StandaloneReleaseSource, url: string) {
  return decodeReleaseOrThrow(
    await fetchJson(source, url, `No OpenWaggle release was found at ${url}.`),
    url,
  )
}

/** One exact release by its tag, or the one `OPENWAGGLE_RELEASE_API_URL` names. */
export async function findTaggedRelease(source: StandaloneReleaseSource, tag: string) {
  if (source.releaseApiUrl) return findOverriddenRelease(source, source.releaseApiUrl)
  const url = `${source.releasesApiUrl}/tags/${encodeURIComponent(tag)}`
  return decodeReleaseOrThrow(
    await fetchJson(source, url, `OpenWaggle release ${tag} was not found.`),
    url,
  )
}

/** Whether the release lists the checksum file, the first check's input. */
export function checksumsAsset(release: StandaloneRelease) {
  return releaseAsset(release, RELEASE_CHECKSUMS_ASSET_NAME)
}

/**
 * Streams a release asset into `directory` (a private 0700 folder the caller made), writing the
 * file 0600 and hashing the bytes as they arrive.
 */
export function downloadReleaseAsset(
  source: StandaloneReleaseSource,
  asset: StandaloneReleaseAsset,
  directory: string,
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const response = yield* Effect.tryPromise({
      try: () => fetchPinned(source, asset.url, { timeoutMs: DOWNLOAD_TIMEOUT_MS }),
      catch: asError,
    })
    if (!response.ok || !response.body) {
      return yield* Effect.fail(
        new CliError('internal', `Downloading ${asset.name} failed with HTTP ${response.status}.`),
      )
    }
    const target = path.join(directory, asset.name)
    const hasher = sha256Hasher()
    const reader = response.body.getReader()
    yield* Effect.scoped(
      Effect.gen(function* () {
        const file = yield* fs.open(target, { flag: 'w', mode: DOWNLOAD_FILE_MODE })
        while (true) {
          const chunk = yield* Effect.tryPromise({ try: () => reader.read(), catch: asError })
          if (chunk.done) return
          hasher.update(chunk.value)
          yield* file.writeAll(chunk.value)
        }
      }),
    )
    return {
      name: asset.name,
      path: target,
      sha256: hasher.digest('hex'),
    } satisfies DownloadedReleaseAsset
  })
}
