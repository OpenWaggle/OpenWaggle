import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CliError } from '../../../cli-error'
import {
  fetchPinned,
  type ReleaseFetch,
  standaloneReleaseSource,
} from '../standalone-release-fetch'
import {
  downloadReleaseAsset,
  findChannelRelease,
  findTaggedRelease,
} from '../standalone-release-source'
import { runPlatform } from '../standalone-update-platform'
import {
  fakeReleaseServer,
  makeTemporaryDirectory,
  removeTemporaryDirectories,
  sha256Hex,
} from './standalone-update.test-support'

const PRIVATE_FILE_MODE = 0o600
const FILE_PERMISSIONS = 0o777

function redirects(hops: Readonly<Record<string, string>>) {
  const seen: string[] = []
  const fetch: ReleaseFetch = async (url) => {
    seen.push(url)
    const location = hops[url]
    return location === undefined
      ? new Response('ok')
      : new Response(null, { status: 302, headers: { location } })
  }
  return { fetch, seen }
}

afterEach(removeTemporaryDirectories)

describe('standalone Host release source (ADR 0095)', () => {
  it('follows HTTPS redirects and refuses one that leaves HTTPS, even with a loopback override', async () => {
    const pinned = redirects({
      'https://api.test/a': 'https://objects.test/b',
      'https://objects.test/b': 'http://127.0.0.1:8080/c',
    })
    const source = standaloneReleaseSource({
      fetch: pinned.fetch,
      releaseApiUrl: 'http://127.0.0.1:8080/release',
    })

    await expect(fetchPinned(source, 'https://api.test/a', { timeoutMs: 1_000 })).rejects.toThrow(
      'Refusing a redirect from HTTPS to an insecure URL',
    )
    expect(pinned.seen).toEqual(['https://api.test/a', 'https://objects.test/b'])
  })

  it.each([
    ['plain HTTP without an override', undefined, 'http://127.0.0.1:8080/file'],
    [
      'remote HTTP with a loopback override',
      'http://127.0.0.1:8080/release',
      'http://example.com/file',
    ],
    [
      'loopback-looking userinfo',
      'http://127.0.0.1:8080/release',
      'http://127.0.0.1:80@evil.test/file',
    ],
  ])('refuses %s before fetching', async (_case, override, url) => {
    const fetch = vi.fn<ReleaseFetch>()
    const source = standaloneReleaseSource({
      fetch,
      ...(override === undefined ? {} : { releaseApiUrl: override }),
    })

    await expect(fetchPinned(source, url, { timeoutMs: 1_000 })).rejects.toThrow('insecure URL')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('serves loopback HTTP only from a loopback release API override, as install.sh does', async () => {
    const pinned = redirects({})
    const source = standaloneReleaseSource({
      fetch: pinned.fetch,
      releaseApiUrl: 'http://127.0.0.1:8080/release',
    })

    const response = await fetchPinned(source, 'http://localhost:8080/file', { timeoutMs: 1_000 })

    expect(await response.text()).toBe('ok')
    expect(() =>
      standaloneReleaseSource({ fetch: pinned.fetch, releasesApiUrl: 'http://example.com/r' }),
    ).toThrow('Refusing an insecure release API URL')
  })

  it('picks the newest release the channel receives that already publishes this tarball', async () => {
    const tarball = (version: string, arch = 'x64') => ({
      [`openwaggle-host-${version}-linux-${arch}.tar.gz`]: 'bytes',
    })
    const server = fakeReleaseServer([
      { tag: 'v1.3.0-alpha.1', files: tarball('1.3.0-alpha.1') },
      { tag: 'v1.2.0-rc.1', files: tarball('1.2.0-rc.1', 'arm64') },
      { tag: 'v1.1.0', files: tarball('1.1.0') },
      { tag: 'v1.2.0-beta.3', files: tarball('1.2.0-beta.3') },
    ])
    const source = standaloneReleaseSource({
      fetch: server.fetch,
      releasesApiUrl: server.releasesApiUrl,
    })

    expect((await findChannelRelease(source, 'beta', 'x64'))?.tag).toBe('v1.2.0-beta.3')
    expect((await findChannelRelease(source, 'stable', 'x64'))?.tag).toBe('v1.1.0')
    expect((await findChannelRelease(source, 'alpha', 'arm64'))?.tag).toBe('v1.2.0-rc.1')
  })

  it.each(['v../..', 'v1.0.0/../../evil', 'vv1.0.0', 'v1.0', '../current'])(
    'refuses a release tagged %j, whose version would name a folder',
    async (tag) => {
      const server = fakeReleaseServer([{ tag, files: {} }])
      const source = standaloneReleaseSource({
        fetch: server.fetch,
        releaseApiUrl: `${server.releasesApiUrl}/tags/${encodeURIComponent(tag)}`,
      })

      await expect(findTaggedRelease(source, 'v1.1.0')).rejects.toThrow(
        'is not an OpenWaggle release version',
      )
      await expect(findChannelRelease(source, 'stable', 'x64')).rejects.toThrow(
        'is not an OpenWaggle release version',
      )
    },
  )

  it('skips a listed release whose tag is not a release version, and an asset named as a path', async () => {
    const server = fakeReleaseServer([
      { tag: 'v9.9.9/../../evil', files: { 'openwaggle-host-9.9.9-linux-x64.tar.gz': 'x' } },
      { tag: 'v1.1.0', files: { 'openwaggle-host-1.1.0-linux-x64.tar.gz': 'x', '../x': 'x' } },
    ])
    const source = standaloneReleaseSource({
      fetch: server.fetch,
      releasesApiUrl: server.releasesApiUrl,
    })

    const release = await findChannelRelease(source, 'stable', 'x64')

    expect(release?.tag).toBe('v1.1.0')
    expect(release?.assets.map((asset) => asset.name)).toEqual([
      'openwaggle-host-1.1.0-linux-x64.tar.gz',
    ])
  })

  it.each([
    ['TimeoutError', 'timeout', 'did not answer within 1 seconds'],
    ['AbortError', 'timeout', 'did not answer within 1 seconds'],
    ['TypeError', 'internal', 'Could not reach https://api.test/a: fetch failed'],
  ])('reports a fetch that fails with a %s as %s', async (name, kind, message) => {
    const failure =
      name === 'TypeError' ? new TypeError('fetch failed') : new DOMException('gone', name)
    const source = standaloneReleaseSource({ fetch: () => Promise.reject(failure) })

    const error = await fetchPinned(source, 'https://api.test/a', { timeoutMs: 1_000 }).catch(
      (caught: unknown) => caught,
    )

    expect(error).toBeInstanceOf(CliError)
    expect(error).toMatchObject({ kind, message: expect.stringContaining(message) })
  })

  it('reports a download whose body stops arriving in time as a timeout', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('partial'))
        controller.error(new DOMException('The operation timed out.', 'TimeoutError'))
      },
    })
    const source = standaloneReleaseSource({ fetch: async () => new Response(body) })
    const directory = await makeTemporaryDirectory('openwaggle-download-')

    const error = await runPlatform(
      downloadReleaseAsset(source, { name: 'a.tar.gz', url: 'https://r.test/a.tar.gz' }, directory),
    ).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(CliError)
    expect(error).toMatchObject({ kind: 'timeout' })
  })

  it('streams a download into a private file and hashes what it wrote', async () => {
    const bytes = new TextEncoder().encode('tarball bytes')
    const server = fakeReleaseServer([{ tag: 'v1.0.0', files: { 'a.tar.gz': bytes } }])
    const source = standaloneReleaseSource({ fetch: server.fetch })
    const directory = await makeTemporaryDirectory('openwaggle-download-')

    const downloaded = await runPlatform(
      downloadReleaseAsset(
        source,
        { name: 'a.tar.gz', url: 'https://releases.test/download/v1.0.0/a.tar.gz' },
        directory,
      ),
    )

    expect(downloaded).toEqual({
      name: 'a.tar.gz',
      path: path.join(directory, 'a.tar.gz'),
      sha256: sha256Hex(bytes),
    })
    expect((await fs.stat(downloaded.path)).mode & FILE_PERMISSIONS).toBe(PRIVATE_FILE_MODE)
  })
})
