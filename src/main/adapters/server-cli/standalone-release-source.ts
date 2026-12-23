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
import {
  fetchPinned,
  networkFailure,
  readPinned,
  type StandaloneReleaseSource,
} from './standalone-release-fetch'

/*
 * Which standalone Host releases `openwaggle update` finds, and how it downloads one (ADR 0095),
 * all through the pinned HTTPS fetch of `standalone-release-fetch.ts`.
 */

const RELEASES_PER_PAGE = 100
const MAX_RELEASE_PAGES = 100
const MS_PER_SECOND = 1_000
const SECONDS_PER_MINUTE = 60
const METADATA_TIMEOUT_MS = 30 * MS_PER_SECOND
const DOWNLOAD_TIMEOUT_MS = 15 * SECONDS_PER_MINUTE * MS_PER_SECOND
const HTTP_NOT_FOUND = 404
const DOWNLOAD_FILE_MODE = 0o600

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

/** A downloaded release file and the SHA-256 of the bytes written to it. */
export interface DownloadedReleaseAsset {
  readonly name: string
  readonly path: string
  readonly sha256: string
}

function fetchJson(source: StandaloneReleaseSource, url: string, missing: string) {
  const options = { timeoutMs: METADATA_TIMEOUT_MS, accept: 'application/vnd.github+json' }
  return readPinned(source, url, options, async (response) => {
    if (response.status === HTTP_NOT_FOUND) throw new CliError('not_found', missing)
    // A rate limit or server error is not a missing release.
    if (!response.ok) {
      throw new CliError('internal', `Reading ${url} failed with HTTP ${response.status}.`)
    }
    const body: unknown = await response.json()
    return body
  })
}

/** Reads a small text asset, such as `SHA256SUMS.txt`, into memory through the pinned fetch. */
export function fetchReleaseText(source: StandaloneReleaseSource, url: string) {
  return readPinned(source, url, { timeoutMs: METADATA_TIMEOUT_MS }, (response) => {
    if (!response.ok) {
      throw new CliError('internal', `Downloading ${url} failed with HTTP ${response.status}.`)
    }
    return response.text()
  })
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
      catch: (error) => networkFailure(asset.url, error, DOWNLOAD_TIMEOUT_MS),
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
          const chunk = yield* Effect.tryPromise({
            try: () => reader.read(),
            catch: (error) => networkFailure(asset.url, error, DOWNLOAD_TIMEOUT_MS),
          })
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
