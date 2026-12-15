/**
 * The app release the website's Download buttons offer (`app-download.ts`), read from GitHub's
 * releases feed (`releases.atom`), the listing electron-updater reads too. The feed is not rate
 * limited like the unauthenticated REST API, whose 60 requests an hour per address Cloudflare's
 * shared egress addresses would exhaust. It lists only published releases, and the release
 * workflow publishes a release only after its installers are uploaded and verified. GitHub's
 * "Latest" badge is no help: every app build is a pre-release, so it can sit on a package release.
 *
 * Like `install.sh`, the button offers Stable once a Stable release exists and, before that, the
 * newest Beta or release candidate; it never offers Alpha.
 *
 * The feed takes two to three seconds to answer, so a click never waits for it when any tag is
 * known: the server instance's own copy, or else the copy in Cloudflare's cache for this
 * location (`edgeReleaseTagStore`). A copy older than {@link RELEASE_TAG_FRESH_MS} is still used,
 * and the feed is read again after the response. Only a location with no copy at all waits.
 */
import type { BackgroundTasks, OutboundFetch } from './cloudflare'
import type { StatisticsDependencies } from './dependencies'
import { isRecord } from './http'

export const RELEASES_FEED_URL = 'https://github.com/OpenWaggle/OpenWaggle/releases.atom'
/** After this long, a known tag is still used but the feed is read again. */
export const RELEASE_TAG_FRESH_MS = 5 * 60 * 1000
/** After a failed read, the feed is not read again for this long, so an outage is not hammered. */
export const RELEASE_FEED_RETRY_MS = 60 * 1000
/** How long Cloudflare's cache keeps a location's copy of the tag. */
const RELEASE_TAG_CACHE_SECONDS = 24 * 60 * 60
/** A click with no known tag waits at most this long for GitHub before falling back. */
const RELEASES_FEED_TIMEOUT_MS = 8000
/** The Cache API key of the copy; a name of its own, never a page of the site. */
const RELEASE_TAG_CACHE_KEY = 'https://app-release-tag.openwaggle.internal/v1'

/**
 * The alternate link of a feed entry. Release notes in `<content>` are escaped, so a release URL
 * they mention never matches; neither does the feed's own link, which names no tag.
 */
const RELEASE_TAG_LINK =
  /<link\b[^>]*\bhref="https:\/\/github\.com\/OpenWaggle\/OpenWaggle\/releases\/tag\/([^"?#]+)"/gu
const APP_RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)(?:-(beta|rc)\.(\d+))?$/u
const CHANNEL_RANK: Readonly<Record<string, number>> = { beta: 1, rc: 2, stable: 3 }
const STABLE_RANK = 3
/** A version is `[major, minor, patch, channel rank, build]`. */
const CHANNEL_RANK_INDEX = 3
const VERSION_PARTS = 5

/** Release tags in the order the feed lists them, newest first. */
export function releaseTagsFromFeed(feed: string) {
  const tags = [...feed.matchAll(RELEASE_TAG_LINK)].flatMap(([, tag]) => decodedTag(tag ?? ''))
  return [...new Set(tags)]
}

/** The tag of one entry link, or none when its escapes are malformed, so one entry cannot fail all. */
function decodedTag(encoded: string) {
  try {
    return [decodeURIComponent(encoded)]
  } catch {
    return []
  }
}

/** `[major, minor, patch, channel rank, build]` of an app release tag, else `undefined`. */
function appVersion(tag: string) {
  const match = APP_RELEASE_TAG.exec(tag)
  if (match === null) return undefined
  const [, major, minor, patch, channel = 'stable', build = '0'] = match
  const parts: readonly number[] = [
    Number(major),
    Number(minor),
    Number(patch),
    CHANNEL_RANK[channel] ?? 0,
    Number(build),
  ]
  return parts
}

function compareVersions(left: readonly number[], right: readonly number[]) {
  for (let index = 0; index < VERSION_PARTS; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/**
 * The app release the Download button offers among `tags`: the newest Stable one, or the newest
 * Beta or release candidate while there is no Stable one. Package releases and Alpha builds
 * never qualify.
 */
export function newestAppReleaseTag(tags: readonly string[]) {
  const releases = tags.flatMap((tag) => {
    const version = appVersion(tag)
    return version === undefined ? [] : [{ tag, version }]
  })
  const stable = releases.filter(({ version }) => version[CHANNEL_RANK_INDEX] === STABLE_RANK)
  const candidates = stable.length > 0 ? stable : releases
  const newest = candidates.reduce<(typeof releases)[number] | undefined>(
    (best, release) =>
      best === undefined || compareVersions(release.version, best.version) > 0 ? release : best,
    undefined,
  )
  return newest?.tag
}

async function fetchNewestAppReleaseTag(fetch: OutboundFetch) {
  const response = await fetch(RELEASES_FEED_URL, {
    headers: { Accept: 'application/atom+xml', 'User-Agent': 'openwaggle.ai download' },
    signal: AbortSignal.timeout(RELEASES_FEED_TIMEOUT_MS),
  })
  if (!response.ok) return undefined
  return newestAppReleaseTag(releaseTagsFromFeed(await response.text()))
}

/** A tag and when the feed listed it. */
export interface KnownReleaseTag {
  readonly tag: string
  readonly readAt: number
}

/** Where a location keeps its copy of the tag, shared by its server instances. */
export interface ReleaseTagStore {
  read(): Promise<KnownReleaseTag | undefined>
  write(known: KnownReleaseTag): Promise<void>
}

/** The part of Cloudflare's `caches.default` the store calls. */
interface EdgeCache {
  match(key: string): Promise<Response | undefined>
  put(key: string, response: Response): Promise<void>
}

function isEdgeCache(value: unknown): value is EdgeCache {
  return (
    typeof value === 'object' &&
    value !== null &&
    'match' in value &&
    typeof value.match === 'function' &&
    'put' in value &&
    typeof value.put === 'function'
  )
}

function knownReleaseTag(value: unknown) {
  if (!isRecord(value)) return undefined
  const { tag, readAt } = value
  const known: KnownReleaseTag | undefined =
    typeof tag === 'string' && appVersion(tag) !== undefined && typeof readAt === 'number'
      ? { tag, readAt }
      : undefined
  return known
}

/**
 * The copy in Cloudflare's cache for this location, kept for a day, or `undefined` where the
 * runtime has no `caches.default`.
 */
export function edgeReleaseTagStore(caches: unknown) {
  const cache = isRecord(caches) ? caches.default : undefined
  if (!isEdgeCache(cache)) return undefined
  const store: ReleaseTagStore = {
    read: async () => {
      const response = await cache.match(RELEASE_TAG_CACHE_KEY)
      const body: unknown = response === undefined ? undefined : await response.json()
      return knownReleaseTag(body)
    },
    write: async (known) => {
      const headers = { 'Cache-Control': `max-age=${RELEASE_TAG_CACHE_SECONDS}` }
      await cache.put(RELEASE_TAG_CACHE_KEY, Response.json(known, { headers }))
    },
  }
  return store
}

/** Resolves the tag of the release to offer, or `undefined` when none is known. */
export type AppReleaseResolver = (tasks: BackgroundTasks) => Promise<string | undefined>

/**
 * A resolver that answers from a known tag at once and reads the feed again after the response
 * once the tag is older than {@link RELEASE_TAG_FRESH_MS}, one read at a time. A failed read keeps
 * the tag it had, and the feed is not read again for {@link RELEASE_FEED_RETRY_MS}.
 */
export function createAppReleaseResolver(
  dependencies: Pick<StatisticsDependencies, 'fetch' | 'now'>,
  store?: ReleaseTagStore,
) {
  let known: KnownReleaseTag | undefined
  let reading: Promise<string | undefined> | undefined
  let failedAt: number | undefined
  const read = async () => {
    const tag = await fetchNewestAppReleaseTag(dependencies.fetch).catch(() => undefined)
    if (tag === undefined) {
      failedAt = dependencies.now()
      return undefined
    }
    failedAt = undefined
    known = { tag, readAt: dependencies.now() }
    await store?.write(known).catch(() => undefined)
    return tag
  }
  const retryWaiting = () =>
    failedAt !== undefined && dependencies.now() - failedAt < RELEASE_FEED_RETRY_MS
  const readOnce = () => {
    reading ??= read().finally(() => {
      reading = undefined
    })
    return reading
  }
  const resolve: AppReleaseResolver = async (tasks) => {
    known ??= await store?.read().catch(() => undefined)
    if (known === undefined) return retryWaiting() ? undefined : readOnce()
    const stale = dependencies.now() - known.readAt >= RELEASE_TAG_FRESH_MS
    if (stale && !retryWaiting()) tasks.waitUntil(readOnce())
    return known.tag
  }
  return resolve
}
