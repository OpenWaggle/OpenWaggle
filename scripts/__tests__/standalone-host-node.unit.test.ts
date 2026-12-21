import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { NODE_26_SETUP_STEP } from '../release-ci-policy-node-runtime-steps'
import {
  assertPinnedSha256,
  ensurePinnedNodeArchive,
  privatePinnedNodeArchive,
  isStandaloneHostArch,
  STANDALONE_HOST_ARCHES,
  STANDALONE_HOST_NODE_DISTRIBUTIONS,
  STANDALONE_HOST_NODE_VERSION,
  type StandaloneNodeDistribution,
  trimBundledNodeDirectory,
} from '../standalone-host-node'

const temporaryRoots: string[] = []

async function makeTempDir(prefix: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  temporaryRoots.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })),
  )
})

function sha256Of(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

function fakeDistribution(payload: string, sha256 = sha256Of(payload)) {
  const distribution: StandaloneNodeDistribution = {
    version: STANDALONE_HOST_NODE_VERSION,
    arch: 'x64',
    fileName: 'node-v26.15.0-linux-x64.tar.xz',
    url: 'https://nodejs.org/dist/v26.15.0/node-v26.15.0-linux-x64.tar.xz',
    sha256,
  }
  return distribution
}

describe('standalone Host Node distribution pins', () => {
  it('pins the exact Node.js 26 version CI tests against for both Linux architectures', () => {
    expect(NODE_26_SETUP_STEP).toContain(`node-version: ${STANDALONE_HOST_NODE_VERSION}`)
    for (const arch of STANDALONE_HOST_ARCHES) {
      const dist = STANDALONE_HOST_NODE_DISTRIBUTIONS[arch]
      expect(dist.version).toBe(STANDALONE_HOST_NODE_VERSION)
      expect(dist.arch).toBe(arch)
      expect(dist.fileName).toBe(`node-v${STANDALONE_HOST_NODE_VERSION}-linux-${arch}.tar.xz`)
      expect(dist.url).toBe(
        `https://nodejs.org/dist/v${STANDALONE_HOST_NODE_VERSION}/${dist.fileName}`,
      )
      expect(dist.sha256).toMatch(/^[0-9a-f]{64}$/u)
    }
    expect(STANDALONE_HOST_NODE_DISTRIBUTIONS.x64.sha256).not.toBe(
      STANDALONE_HOST_NODE_DISTRIBUTIONS.arm64.sha256,
    )
    expect(isStandaloneHostArch('x64')).toBe(true)
    expect(isStandaloneHostArch('arm64')).toBe(true)
    expect(isStandaloneHostArch('ia32')).toBe(false)
  })

  it('accepts a matching SHA-256 and refuses a mismatch with both digests', () => {
    const digest = sha256Of('ok')
    expect(() =>
      assertPinnedSha256({
        actualSha256: digest.toUpperCase(),
        expectedSha256: digest,
        label: 'node.tar.xz',
      }),
    ).not.toThrow()
    expect(() =>
      assertPinnedSha256({
        actualSha256: sha256Of('tampered'),
        expectedSha256: digest,
        label: 'node.tar.xz',
      }),
    ).toThrow(/SHA-256 mismatch for node\.tar\.xz/u)
  })
})

describe('ensurePinnedNodeArchive', () => {
  it('downloads once, verifies SHA-256, caches outside the tarball, and reuses the verified cache', async () => {
    const cacheDirectory = await makeTempDir('ow-node-cache-')
    const payload = 'fake-node-tar-xz-bytes'
    const distribution = fakeDistribution(payload)
    let fetchCount = 0
    const fetchImpl: typeof fetch = async () => {
      fetchCount += 1
      return new Response(payload, { status: 200 })
    }

    const first = await ensurePinnedNodeArchive({
      distribution,
      cacheDirectory,
      fetchImpl,
      retryDelayMs: 1,
    })
    const second = await ensurePinnedNodeArchive({
      distribution,
      cacheDirectory,
      fetchImpl,
      retryDelayMs: 1,
    })

    expect(first).toBe(path.join(cacheDirectory, distribution.fileName))
    expect(second).toBe(first)
    expect(fetchCount).toBe(1)
  })

  it('refuses a download whose SHA-256 does not match and leaves nothing in the cache', async () => {
    const cacheDirectory = await makeTempDir('ow-node-cache-')
    const distribution = fakeDistribution('expected-bytes')
    const fetchImpl: typeof fetch = async () => new Response('tampered-bytes', { status: 200 })

    await expect(
      ensurePinnedNodeArchive({
        distribution,
        cacheDirectory,
        fetchImpl,
        retryDelayMs: 1,
      }),
    ).rejects.toThrow(/SHA-256 mismatch/u)

    const entries = await fs.readdir(cacheDirectory)
    expect(entries).toEqual([])
  })

  it('deletes a cached archive that no longer matches and downloads a verified one', async () => {
    const cacheDirectory = await makeTempDir('ow-node-cache-')
    const distribution = fakeDistribution('expected-bytes')
    const cachePath = path.join(cacheDirectory, distribution.fileName)
    await fs.writeFile(cachePath, 'corrupted-cache')
    let fetches = 0
    const fetchImpl: typeof fetch = async () => {
      fetches += 1
      return new Response('expected-bytes', { status: 200 })
    }

    await expect(
      ensurePinnedNodeArchive({ distribution, cacheDirectory, fetchImpl, retryDelayMs: 1 }),
    ).resolves.toBe(cachePath)
    expect(fetches).toBe(1)
    expect(await fs.readFile(cachePath, 'utf8')).toBe('expected-bytes')
  })

  it('still refuses when the download replacing a bad cached archive does not match either', async () => {
    const cacheDirectory = await makeTempDir('ow-node-cache-')
    const distribution = fakeDistribution('expected-bytes')
    await fs.writeFile(path.join(cacheDirectory, distribution.fileName), 'corrupted-cache')
    const fetchImpl: typeof fetch = async () => new Response('tampered-bytes', { status: 200 })

    await expect(
      ensurePinnedNodeArchive({ distribution, cacheDirectory, fetchImpl, retryDelayMs: 1 }),
    ).rejects.toThrow(/SHA-256 mismatch/u)
    expect(await fs.readdir(cacheDirectory)).toEqual([])
  })

  it('hands the build a private copy, verified after copying, that only its owner can read', async () => {
    const cacheDirectory = await makeTempDir('ow-node-cache-')
    const privateDirectory = await makeTempDir('ow-node-private-')
    const distribution = fakeDistribution('expected-bytes')
    const fetchImpl: typeof fetch = async () => new Response('expected-bytes', { status: 200 })

    const privatePath = await privatePinnedNodeArchive({
      distribution,
      cacheDirectory,
      privateDirectory,
      fetchImpl,
      retryDelayMs: 1,
    })
    expect(privatePath).toBe(path.join(privateDirectory, distribution.fileName))
    expect(await fs.readFile(privatePath, 'utf8')).toBe('expected-bytes')
    expect((await fs.stat(privatePath)).mode & 0o777).toBe(0o600)
    // The shared cache keeps its own copy for the next build.
    expect(await fs.readdir(cacheDirectory)).toEqual([distribution.fileName])
  })

  it('retries transient HTTP 500 errors and fails immediately on HTTP 404', async () => {
    const cacheDirectory = await makeTempDir('ow-node-cache-')
    const payload = 'recovered-node-bytes'
    const distribution = fakeDistribution(payload)
    let attempts = 0
    const flakyFetch: typeof fetch = async () => {
      attempts += 1
      if (attempts === 1) return new Response('unavailable', { status: 503 })
      return new Response(payload, { status: 200 })
    }

    const archivePath = await ensurePinnedNodeArchive({
      distribution,
      cacheDirectory,
      fetchImpl: flakyFetch,
      retryDelayMs: 1,
    })
    expect(attempts).toBe(2)
    expect(await fs.readFile(archivePath, 'utf8')).toBe(payload)

    const cacheDirectory404 = await makeTempDir('ow-node-cache-404-')
    let notFoundAttempts = 0
    const notFoundFetch: typeof fetch = async () => {
      notFoundAttempts += 1
      return new Response('missing', { status: 404 })
    }
    await expect(
      ensurePinnedNodeArchive({
        distribution,
        cacheDirectory: cacheDirectory404,
        fetchImpl: notFoundFetch,
        retryDelayMs: 1,
      }),
    ).rejects.toThrow(/HTTP 404/u)
    expect(notFoundAttempts).toBe(1)
  })
})

describe('privatePinnedNodeArchive when the cache changes between its check and the copy', () => {
  async function setup() {
    const cacheDirectory = await makeTempDir('ow-node-cache-swap-')
    const privateDirectory = await makeTempDir('ow-node-private-swap-')
    const distribution = fakeDistribution('expected-bytes')
    const fetchImpl: typeof fetch = async () => new Response('expected-bytes', { status: 200 })
    return { cacheDirectory, privateDirectory, distribution, fetchImpl, retryDelayMs: 1 }
  }

  it('checks the cache again and copies once more when the first copy does not match', async () => {
    const options = await setup()
    let copies = 0
    // The first copy reads a cache file another process replaced after it was checked.
    const copyFile = async (source: string, destination: string) => {
      copies += 1
      if (copies === 1) await fs.writeFile(source, 'replaced-bytes')
      await fs.copyFile(source, destination)
    }

    const privatePath = await privatePinnedNodeArchive({ ...options, copyFile })
    expect(copies).toBe(2)
    expect(await fs.readFile(privatePath, 'utf8')).toBe('expected-bytes')
  })

  it('refuses and leaves no private copy when every copy differs from the pinned hash', async () => {
    const options = await setup()
    const copyFile = async (_source: string, destination: string) => {
      await fs.writeFile(destination, 'replaced-bytes')
    }

    await expect(privatePinnedNodeArchive({ ...options, copyFile })).rejects.toThrow(
      /SHA-256 mismatch/u,
    )
    expect(await fs.readdir(options.privateDirectory)).toEqual([])
  })
})

describe('ensurePinnedNodeArchive download deadline', () => {
  it('abandons a request whose headers or body stall and retries it', async () => {
    const cacheDirectory = await makeTempDir('ow-node-cache-stall-')
    const payload = 'node-after-stalls'
    const distribution = fakeDistribution(payload)
    let attempts = 0
    const stallingFetch: typeof fetch = async (_url, init) => {
      attempts += 1
      const signal = init?.signal
      if (attempts === 1) {
        // Headers never arrive; only the attempt's deadline ends the wait.
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason))
        })
      }
      if (attempts === 2) {
        // Headers arrive, then the body stops after its first bytes.
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => controller.enqueue(new TextEncoder().encode('partial')),
        })
        return new Response(body, { status: 200 })
      }
      return new Response(payload, { status: 200 })
    }

    const archivePath = await ensurePinnedNodeArchive({
      distribution,
      cacheDirectory,
      fetchImpl: stallingFetch,
      retryDelayMs: 1,
      attemptTimeoutMs: 50,
    })
    expect(attempts).toBe(3)
    expect(await fs.readFile(archivePath, 'utf8')).toBe(payload)
    expect(await fs.readdir(cacheDirectory)).toEqual([distribution.fileName])
  })
})

describe('trimBundledNodeDirectory', () => {
  it('keeps only bin/node and LICENSE of the files a Node Linux archive holds', async () => {
    const nodeDir = await makeTempDir('ow-node-trim-')
    for (const relative of [
      'bin/node',
      'bin/npm',
      'bin/npx',
      'bin/corepack',
      'include/node/node.h',
      'lib/node_modules/npm/index.js',
      'share/man/man1/node.1',
      // The top level of node-v26.15.0-linux-x64.tar.xz: bin/, include/, lib/, share/ and these.
      'CHANGELOG.md',
      'LICENSE',
      'README.md',
    ]) {
      const target = path.join(nodeDir, relative)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, 'x')
    }

    await trimBundledNodeDirectory(nodeDir)

    const remaining = (await fs.readdir(nodeDir, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) =>
        path.relative(nodeDir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'),
      )
      .sort()
    expect(remaining).toEqual(['LICENSE', 'bin/node'])
  })
})
