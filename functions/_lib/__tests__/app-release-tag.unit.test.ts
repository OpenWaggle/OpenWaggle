import { describe, expect, it } from 'vitest'
import {
  createAppReleaseResolver,
  edgeReleaseTagStore,
  type KnownReleaseTag,
  newestAppReleaseTag,
  RELEASE_FEED_RETRY_MS,
  RELEASE_TAG_FRESH_MS,
  RELEASES_FEED_URL,
  type ReleaseTagStore,
  releaseTagsFromFeed,
} from '../app-release-tag'
import { DECEMBER_FEED, releasesFeed } from './app-release-test-support'
import { backgroundTasks, FakeClock, NOW, testDependencies } from './test-support'

describe('the newest app release', () => {
  it('reads release tags from the feed, newest first', () => {
    expect(releaseTagsFromFeed(DECEMBER_FEED)).toEqual([
      'v1.0.0-beta.54',
      'v1.0.0-beta.53',
      'pi-waggle-v0.2.3',
      'v1.0.0-beta.50',
      'extension-sdk-v0.3.2',
    ])
  })

  it('skips an entry whose link has a malformed escape instead of failing the whole feed', () => {
    const feed = DECEMBER_FEED.replace('/tag/v1.0.0-beta.53"', '/tag/v1.0.0-beta.%E0%A4%A"')

    expect(releaseTagsFromFeed(feed)).toEqual([
      'v1.0.0-beta.54',
      'pi-waggle-v0.2.3',
      'v1.0.0-beta.50',
      'extension-sdk-v0.3.2',
    ])
  })

  it('ignores release URLs mentioned in release notes', () => {
    const notes =
      '<content type="html">&lt;a href="https://github.com/OpenWaggle/OpenWaggle/releases/tag/v9.0.0"&gt;next&lt;/a&gt; ' +
      'https://github.com/OpenWaggle/OpenWaggle/releases/tag/v9.0.0 </content></entry>'
    const feed = DECEMBER_FEED.replace('</entry>', notes)

    expect(releaseTagsFromFeed(feed)).not.toContain('v9.0.0')
    expect(newestAppReleaseTag(releaseTagsFromFeed(feed))).toBe('v1.0.0-beta.54')
  })

  it.each<[string, readonly string[], string | undefined]>([
    [
      'skips package releases, whatever GitHub marks Latest',
      ['pi-waggle-v0.2.3', 'v1.0.0-beta.54'],
      'v1.0.0-beta.54',
    ],
    ['compares versions, not feed order', ['v1.0.0-beta.9', 'v1.0.0-beta.10'], 'v1.0.0-beta.10'],
    ['ranks a release candidate above a Beta', ['v1.0.0-beta.60', 'v1.0.0-rc.1'], 'v1.0.0-rc.1'],
    [
      'offers Stable once it exists, as install.sh does',
      ['v1.1.0-beta.2', 'v1.0.0', 'v1.0.1'],
      'v1.0.1',
    ],
    ['never offers Alpha', ['v0.3.0-alpha.69', 'v1.0.0-beta.1'], 'v1.0.0-beta.1'],
    ['finds none among package releases alone', ['pi-waggle-v0.2.3', 'v0.3.0-alpha.69'], undefined],
  ])('%s', (_name, tags, expected) => {
    expect(newestAppReleaseTag(tags)).toBe(expected)
  })
})

function memoryStore(initial?: KnownReleaseTag) {
  const state = { known: initial, writes: 0 }
  const store: ReleaseTagStore = {
    read: async () => state.known,
    write: async (known) => {
      state.known = known
      state.writes += 1
    },
  }
  return { state, store }
}

function resolverWith(responses: (() => Response)[], store?: ReleaseTagStore) {
  const clock = new FakeClock()
  const test = testDependencies(() => {
    const next = responses.shift()
    if (next === undefined) throw new Error('No response left')
    return next()
  }, clock)
  const resolver = createAppReleaseResolver(test.dependencies, store)
  /** Resolves once and lets the background read finish, as the runtime does after a response. */
  const resolve = async () => {
    const background = backgroundTasks()
    const tag = await resolver(background.tasks)
    await background.settle()
    return tag
  }
  return { ...test, clock, resolve }
}

describe('the release resolver', () => {
  it('waits for the feed only while no tag is known, then answers at once', async () => {
    const { resolve, requests, clock } = resolverWith([
      () => new Response(DECEMBER_FEED),
      () => new Response(releasesFeed(['v1.0.0-beta.55'])),
    ])

    expect(await resolve()).toBe('v1.0.0-beta.54')
    await clock.sleep(RELEASE_TAG_FRESH_MS - 1)
    expect(await resolve()).toBe('v1.0.0-beta.54')
    expect(requests).toHaveLength(1)
    // A stale tag still answers; the feed is read again after the response.
    await clock.sleep(1)
    expect(await resolve()).toBe('v1.0.0-beta.54')
    expect(await resolve()).toBe('v1.0.0-beta.55')
    expect(requests.map(({ url }) => url)).toEqual([RELEASES_FEED_URL, RELEASES_FEED_URL])
  })

  it('keeps the last tag it found when GitHub fails', async () => {
    const { resolve, clock } = resolverWith([
      () => new Response(DECEMBER_FEED),
      () => new Response('rate limited', { status: 429 }),
      () => {
        throw new TypeError('network down')
      },
    ])

    expect(await resolve()).toBe('v1.0.0-beta.54')
    await clock.sleep(RELEASE_TAG_FRESH_MS)
    expect(await resolve()).toBe('v1.0.0-beta.54')
    expect(await resolve()).toBe('v1.0.0-beta.54')
  })

  it('waits before reading the feed again after a failure', async () => {
    const { resolve, requests, clock } = resolverWith([
      () => new Response(DECEMBER_FEED),
      () => new Response('', { status: 503 }),
      () => new Response(releasesFeed(['v1.0.0-beta.55'])),
    ])

    expect(await resolve()).toBe('v1.0.0-beta.54')
    await clock.sleep(RELEASE_TAG_FRESH_MS)
    expect(await resolve()).toBe('v1.0.0-beta.54')
    await clock.sleep(RELEASE_FEED_RETRY_MS - 1)
    expect(await resolve()).toBe('v1.0.0-beta.54')
    expect(requests).toHaveLength(2)
    await clock.sleep(1)
    expect(await resolve()).toBe('v1.0.0-beta.54')
    expect(await resolve()).toBe('v1.0.0-beta.55')
    expect(requests).toHaveLength(3)
  })

  it('finds nothing when GitHub fails before any tag is known', async () => {
    const { resolve } = resolverWith([() => new Response('', { status: 503 })])

    expect(await resolve()).toBeUndefined()
  })

  it("answers a new server instance from the location's copy and refreshes the copy", async () => {
    const stale = { tag: 'v1.0.0-beta.53', readAt: NOW - RELEASE_TAG_FRESH_MS }
    const { state, store } = memoryStore(stale)
    const { resolve } = resolverWith([() => new Response(DECEMBER_FEED)], store)

    expect(await resolve()).toBe('v1.0.0-beta.53')
    expect(state).toEqual({ known: { tag: 'v1.0.0-beta.54', readAt: NOW }, writes: 1 })
  })

  it('reads the feed once for clicks that arrive while it is being read', async () => {
    let answer: (response: Response) => void = () => undefined
    const clock = new FakeClock()
    const test = testDependencies(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
      clock,
    )
    const resolver = createAppReleaseResolver(test.dependencies)
    const background = backgroundTasks()
    const clicks = [resolver(background.tasks), resolver(background.tasks)]
    await Promise.resolve()
    answer(new Response(DECEMBER_FEED))

    expect(await Promise.all(clicks)).toEqual(['v1.0.0-beta.54', 'v1.0.0-beta.54'])
    expect(test.requests).toHaveLength(1)
  })
})

describe("the location's copy in Cloudflare's cache", () => {
  function edgeCache() {
    const entries = new Map<string, Response>()
    return {
      entries,
      caches: {
        default: {
          match: async (key: string) => entries.get(key)?.clone(),
          put: async (key: string, response: Response) => {
            entries.set(key, response)
          },
        },
      },
    }
  }

  it('keeps the tag for a day under a key of its own', async () => {
    const cache = edgeCache()
    const store = edgeReleaseTagStore(cache.caches)
    await store?.write({ tag: 'v1.0.0-beta.54', readAt: NOW })

    expect(await store?.read()).toEqual({ tag: 'v1.0.0-beta.54', readAt: NOW })
    const entries = [...cache.entries]
    expect(entries).toHaveLength(1)
    for (const [key, response] of entries) {
      expect(new URL(key).hostname).not.toBe('openwaggle.ai')
      expect(response.headers.get('Cache-Control')).toBe('max-age=86400')
    }
  })

  it.each([undefined, {}, { default: {} }])(
    'is absent where the runtime has no cache: %j',
    (caches) => {
      expect(edgeReleaseTagStore(caches)).toBeUndefined()
    },
  )

  it('ignores a copy that holds no app release tag', async () => {
    const cache = edgeCache()
    const store = edgeReleaseTagStore(cache.caches)
    await store?.write({ tag: 'v1.0.0-beta.54', readAt: NOW })
    for (const key of cache.entries.keys()) {
      cache.entries.set(key, Response.json({ tag: 'pi-waggle-v0.2.3', readAt: NOW }))
    }

    expect(await store?.read()).toBeUndefined()
  })
})
