import { stat, utimes, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProviderCatalogCache, PROVIDER_CATALOG_CACHE_TTL_MS } from '../pi-provider-service'

let agentDir: string
let now: number

beforeEach(async () => {
  agentDir = await mkdtemp(path.join(tmpdir(), 'ow-catalog-cache-'))
  now = 1_000
})

afterEach(async () => {
  await rm(agentDir, { recursive: true, force: true })
})

function cache() {
  return createProviderCatalogCache<string>({ agentDir, now: () => now })
}

const NO_EXTENSIONS = { enabledOpenWaggleExtensionPackagePaths: [] }

describe('provider catalog cache', () => {
  it("reuses a project's catalog for a short while", async () => {
    const catalogs = cache()
    const load = vi.fn(async () => 'catalog')

    await catalogs.read('/repo', NO_EXTENSIONS, load)
    now += PROVIDER_CATALOG_CACHE_TTL_MS - 1
    await catalogs.read('/repo', NO_EXTENSIONS, load)
    expect(load).toHaveBeenCalledTimes(1)

    now += 1
    await catalogs.read('/repo', NO_EXTENSIONS, load)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shares one load between concurrent reads', async () => {
    const catalogs = cache()
    const load = vi.fn(async () => 'catalog')

    await Promise.all([
      catalogs.read('/repo', NO_EXTENSIONS, load),
      catalogs.read('/repo', NO_EXTENSIONS, load),
    ])

    expect(load).toHaveBeenCalledTimes(1)
  })

  it('reads each project and each extension selection on its own', async () => {
    const catalogs = cache()
    const load = vi.fn(async () => 'catalog')

    await catalogs.read('/repo', NO_EXTENSIONS, load)
    await catalogs.read('/other', NO_EXTENSIONS, load)
    await catalogs.read('/repo', { enabledOpenWaggleExtensionPackagePaths: ['/ext'] }, load)

    expect(load).toHaveBeenCalledTimes(3)
  })

  it.each(['auth.json', 'models.json', 'settings.json'])(
    'reads again once %s changes, so a fresh sign-in is never reported unavailable',
    async (file) => {
      const catalogs = cache()
      await catalogs.read('/repo', NO_EXTENSIONS, async () => 'signed out')

      await writeFile(path.join(agentDir, file), '{"anthropic":{"type":"api_key"}}')

      await expect(catalogs.read('/repo', NO_EXTENSIONS, async () => 'signed in')).resolves.toBe(
        'signed in',
      )
    },
  )

  it('reads again after a same-size rewrite within the same millisecond', async () => {
    const auth = path.join(agentDir, 'auth.json')
    await writeFile(auth, '{"a":1}')
    const catalogs = cache()
    await catalogs.read('/repo', NO_EXTENSIONS, async () => 'before')
    const before = await stat(auth)

    await writeFile(auth, '{"b":2}')
    // The same size and whole millisecond: only the fraction of the millisecond differs.
    const wholeMs = Math.floor(before.mtimeMs)
    const fraction = before.mtimeMs - wholeMs === 0.5 ? 0.25 : 0.5
    await utimes(auth, before.atime, (wholeMs + fraction) / 1000)
    expect(Math.floor((await stat(auth)).mtimeMs)).toBe(wholeMs)

    await expect(catalogs.read('/repo', NO_EXTENSIONS, async () => 'after')).resolves.toBe('after')
  })

  it("reads again once the project's Pi or OpenWaggle settings change", async () => {
    const project = await mkdtemp(path.join(tmpdir(), 'ow-catalog-project-'))
    try {
      const catalogs = cache()
      await catalogs.read(project, NO_EXTENSIONS, async () => 'before')
      await writeFile(path.join(project, 'marker'), '')
      await expect(catalogs.read(project, NO_EXTENSIONS, async () => 'same')).resolves.toBe(
        'before',
      )

      for (const dir of ['.pi', '.openwaggle']) {
        await mkdir(path.join(project, dir))
        await writeFile(path.join(project, dir, 'settings.json'), '{}')
        await expect(catalogs.read(project, NO_EXTENSIONS, async () => dir)).resolves.toBe(dir)
      }
    } finally {
      await rm(project, { recursive: true, force: true })
    }
  })

  it('does not keep a failed load', async () => {
    const catalogs = cache()
    await expect(
      catalogs.read('/repo', NO_EXTENSIONS, async () => {
        throw new Error('extension failed')
      }),
    ).rejects.toThrow('extension failed')

    await expect(catalogs.read('/repo', NO_EXTENSIONS, async () => 'catalog')).resolves.toBe(
      'catalog',
    )
  })

  it('does not keep a catalog read before provider availability settled (#603)', async () => {
    const catalogs = createProviderCatalogCache<{ readonly settled: boolean }>({
      agentDir,
      now: () => now,
      keep: (catalog) => catalog.settled,
    })
    const load = vi
      .fn<() => Promise<{ readonly settled: boolean }>>()
      .mockResolvedValueOnce({ settled: false })
      .mockResolvedValue({ settled: true })

    await expect(catalogs.read('/repo', NO_EXTENSIONS, load)).resolves.toEqual({ settled: false })
    await expect(catalogs.read('/repo', NO_EXTENSIONS, load)).resolves.toEqual({ settled: true })
    await catalogs.read('/repo', NO_EXTENSIONS, load)
    expect(load).toHaveBeenCalledTimes(2)
  })
})
