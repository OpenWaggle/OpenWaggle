import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { PROJECT_ICON_MAX_BYTES } from '../../../domain/project-icon/project-icon-locations'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { type AvatarFetch, githubAvatarUrl } from '../github-avatar'
import { makeFilesystemProjectIconSource } from '../filesystem-project-icon-source'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7])
const PNG_DATA_URL = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`

function imageResponse(
  body: Uint8Array<ArrayBuffer>,
  url = 'https://avatars.githubusercontent.com/u/1?size=64',
) {
  const response = new Response(body, { status: 200, headers: { 'content-type': 'image/png' } })
  Object.defineProperty(response, 'url', { value: url })
  return response
}

async function source(fetchResource: (url: string, init: RequestInit) => Promise<Response>) {
  const cacheDirectory = await temporaryTestDirectory('ow-project-avatars-')
  return {
    cacheDirectory,
    source: makeFilesystemProjectIconSource({ cacheDirectory, fetchResource }),
  }
}

describe('GitHub avatar download', () => {
  it('asks github.com for a 64 px avatar with no credentials', async () => {
    const fetchResource = vi.fn<AvatarFetch>(() => Promise.resolve(imageResponse(PNG)))
    const { source: icons } = await source(fetchResource)

    expect(await Effect.runPromise(icons.fetchAvatar('OpenWaggle'))).toBe(PNG_DATA_URL)

    expect(githubAvatarUrl('OpenWaggle')).toBe('https://github.com/OpenWaggle.png?size=64')
    const [url, init] = fetchResource.mock.calls[0] ?? []
    expect(url).toBe('https://github.com/OpenWaggle.png?size=64')
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit' })
    const headers = new Headers(init?.headers)
    expect([...headers.keys()]).toEqual(['accept'])
  })

  it.each([
    ['a failing status', () => Promise.resolve(new Response('no', { status: 404 }))],
    ['a network failure', () => Promise.reject(new Error('offline'))],
    [
      'bytes that are not an image',
      () => Promise.resolve(imageResponse(new TextEncoder().encode('<html>sign in</html>'))),
    ],
    [
      'an answer from another host',
      () => Promise.resolve(imageResponse(PNG, 'https://evil.example/avatar.png')),
    ],
    [
      'an image over the size limit',
      () => Promise.resolve(imageResponse(new Uint8Array(PROJECT_ICON_MAX_BYTES + 1))),
    ],
  ])('gives nothing for %s', async (_label, answer) => {
    const { source: icons } = await source(answer)

    expect(await Effect.runPromise(icons.fetchAvatar('acme'))).toBeNull()
  })
})

describe('kept avatars', () => {
  it('keeps an avatar under the cache folder and reads it back', async () => {
    const { cacheDirectory, source: icons } = await source(() =>
      Promise.reject(new Error('unused')),
    )

    expect(await Effect.runPromise(icons.readCachedAvatar('Acme'))).toBeNull()
    await Effect.runPromise(
      icons.writeCachedAvatar('Acme', { dataUrl: PNG_DATA_URL, fetchedAt: 42 }),
    )

    expect(await Effect.runPromise(icons.readCachedAvatar('Acme'))).toEqual({
      dataUrl: PNG_DATA_URL,
      fetchedAt: 42,
    })
    expect(await fs.readdir(path.join(cacheDirectory, 'github-avatars'))).toEqual(['acme.json'])
  })

  it('treats a damaged copy as none', async () => {
    const { cacheDirectory, source: icons } = await source(() =>
      Promise.reject(new Error('unused')),
    )
    await fs.mkdir(path.join(cacheDirectory, 'github-avatars'))
    await fs.writeFile(
      path.join(cacheDirectory, 'github-avatars', 'acme.json'),
      '{"fetchedAt":"x"}',
    )

    expect(await Effect.runPromise(icons.readCachedAvatar('acme'))).toBeNull()
  })
})

describe('project folder lookup', () => {
  // Regression: a project with no icon was searched again on every ask (PR #825 review).
  it('reuses a lookup, found or not, for a minute, then reads the folder again', async () => {
    const project = await temporaryTestDirectory('ow-project-icon-lookup-')
    const cacheDirectory = await temporaryTestDirectory('ow-project-avatars-')
    let now = 1_000
    const icons = makeFilesystemProjectIconSource({
      cacheDirectory,
      fetchResource: () => Promise.reject(new Error('unused')),
      now: () => now,
    })

    expect(await Effect.runPromise(icons.findLocalIcon(project))).toBeNull()
    await fs.writeFile(path.join(project, 'favicon.png'), PNG)
    now += 59_999
    expect(await Effect.runPromise(icons.findLocalIcon(project))).toBeNull()
    now += 1
    expect(await Effect.runPromise(icons.findLocalIcon(project))).toBe(PNG_DATA_URL)
  })
})

// Regression: each project of one owner downloaded the avatar again, failures too (PR #825 review).
describe('GitHub avatar sharing', () => {
  it('downloads at most four owners at once, then the rest as those finish', async () => {
    const answers: (() => void)[] = []
    const fetchResource = vi.fn<AvatarFetch>(
      () =>
        new Promise((resolve) => {
          answers.push(() => resolve(imageResponse(PNG)))
        }),
    )
    const { source: icons } = await source(fetchResource)
    const owners = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']

    const all = Promise.all(owners.map((owner) => Effect.runPromise(icons.fetchAvatar(owner))))
    await vi.waitFor(() => expect(fetchResource).toHaveBeenCalledTimes(4))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetchResource).toHaveBeenCalledTimes(4)
    for (const answer of answers.splice(0)) answer()
    await vi.waitFor(() => expect(fetchResource).toHaveBeenCalledTimes(6))
    for (const answer of answers.splice(0)) answer()

    expect(await all).toEqual(owners.map(() => PNG_DATA_URL))
  })

  it('downloads one owner once for concurrent projects and remembers a failure', async () => {
    const fetchResource = vi.fn<AvatarFetch>(() => Promise.reject(new Error('offline')))
    const { source: icons } = await source(fetchResource)

    const answers = await Promise.all(
      ['OpenWaggle', 'openwaggle', 'OpenWaggle'].map((owner) =>
        Effect.runPromise(icons.fetchAvatar(owner)),
      ),
    )
    await Effect.runPromise(icons.fetchAvatar('OpenWaggle'))

    expect(answers).toEqual([null, null, null])
    expect(fetchResource).toHaveBeenCalledTimes(1)
  })

  it("keeps one owner's avatar when the projects that share it write at once", async () => {
    const { cacheDirectory, source: icons } = await source(() =>
      Promise.reject(new Error('unused')),
    )
    const avatar = { dataUrl: PNG_DATA_URL, fetchedAt: 1 }

    await Promise.all(
      [1, 2, 3].map(() => Effect.runPromise(icons.writeCachedAvatar('OpenWaggle', avatar))),
    )

    expect(await Effect.runPromise(icons.readCachedAvatar('OpenWaggle'))).toEqual(avatar)
    expect(await fs.readdir(path.join(cacheDirectory, 'github-avatars'))).toEqual([
      'openwaggle.json',
    ])
  })

  // Regression: an unchanged avatar refreshed after 7 days was never written again (PR #825 review).
  it('writes a later refresh of the same image, so its new time is kept', async () => {
    const { source: icons } = await source(() => Promise.reject(new Error('unused')))

    await Effect.runPromise(
      icons.writeCachedAvatar('OpenWaggle', { dataUrl: PNG_DATA_URL, fetchedAt: 1 }),
    )
    await Effect.runPromise(
      icons.writeCachedAvatar('OpenWaggle', { dataUrl: PNG_DATA_URL, fetchedAt: 2 }),
    )

    expect(await Effect.runPromise(icons.readCachedAvatar('OpenWaggle'))).toEqual({
      dataUrl: PNG_DATA_URL,
      fetchedAt: 2,
    })
  })
})
