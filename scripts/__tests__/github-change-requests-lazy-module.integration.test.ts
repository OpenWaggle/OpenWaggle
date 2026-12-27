import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  GITHUB_CHANGE_REQUESTS_PEER_PACKAGES,
  GITHUB_CHANGE_REQUESTS_PEER_SOURCES,
  type GithubChangeRequestsPeers,
} from '../../src/main/adapters/source-control/github-change-requests/github-change-requests-module-file'
import {
  type GithubChangeRequestsApi,
  loadGithubChangeRequestsModule,
} from '../../src/main/adapters/source-control/github-change-requests/github-change-requests-module'
import { sharedModuleCopyFailures } from '../main-bundle-lazy-modules'
import { packageMembersRead, sourcePeerMembersRead } from '../package-members-read'
import { GITHUB_CHANGE_REQUESTS_LAZY_MODULE } from '../vite/github-change-requests-lazy-module'
import { MAIN_LAZY_MODULE_DEFINE } from '../vite/main-lazy-module-define'
import { buildMainLazyModule } from '../vite/main-lazy-modules'

/**
 * The GitHub change-request driver as the main build emits it beside the main bundle
 * (scripts/vite/github-change-requests-lazy-module.ts), loaded by its loader with the main bundle's
 * own modules handed over.
 */
const FILE = GITHUB_CHANGE_REQUESTS_LAZY_MODULE.fileName

let outDir = ''
let mapSources: readonly string[] = []
let handedOver: GithubChangeRequestsPeers | null = null
let api: GithubChangeRequestsApi | null = null

const requireFile = createRequire(import.meta.url)

/** Requires the built file as the app does, keeping the peers the loader hands it. */
const RECORDING_RUNTIME = {
  requireFile: (file: string) => {
    const loaded: unknown = requireFile(file)
    const load: unknown =
      typeof loaded === 'object' && loaded !== null
        ? Reflect.get(loaded, 'loadGithubChangeRequests')
        : null
    if (typeof load !== 'function') return loaded
    return {
      loadGithubChangeRequests: (peers: GithubChangeRequestsPeers) => {
        handedOver = peers
        const loadedApi: unknown = Reflect.apply(load, loaded, [peers])
        return loadedApi
      },
    }
  },
  flushCompileCache: () => undefined,
  defer: () => undefined,
}

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'github-change-requests-lazy-module-'))
  await buildMainLazyModule(GITHUB_CHANGE_REQUESTS_LAZY_MODULE, outDir, {
    define: MAIN_LAZY_MODULE_DEFINE,
  })
  const map: unknown = JSON.parse(await readFile(path.join(outDir, `${FILE}.map`), 'utf8'))
  const sources: unknown =
    typeof map === 'object' && map !== null ? Reflect.get(map, 'sources') : []
  mapSources = (Array.isArray(sources) ? sources : [])
    .filter((source): source is string => typeof source === 'string')
    .map((source) => source.replace(/^(?:\.\.\/)+/u, ''))
  api = await loadGithubChangeRequestsModule(path.join(outDir, FILE), RECORDING_RUNTIME)
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

describe('the emitted GitHub change-request module', () => {
  it('holds none of its peers and no package: the main bundle hands each over', () => {
    expect(mapSources.filter((source) => !source.startsWith('src/'))).toEqual([])
    expect(
      sharedModuleCopyFailures(
        {
          emitted: new Set([FILE]),
          chunks: [{ file: 'index.js', modules: [...GITHUB_CHANGE_REQUESTS_PEER_SOURCES] }],
          read: () => JSON.stringify({ sources: mapSources }),
        },
        [GITHUB_CHANGE_REQUESTS_LAZY_MODULE],
      ),
    ).toEqual([])
  })

  // Rolldown leaves a member the main bundle did not hand over undefined, which fails only the
  // GitHub call that reads it. A namespace is handed over member by member, so the main bundle
  // keeps only what the driver reads.
  it.each([
    ['effect/Result', 'effect/Result', []],
    ['@openwaggle/ts-match', '@openwaggle/ts-match', []],
    ['@shared/schema', 'src/shared/schema.ts', ['Schema']],
    ['@shared/schemas/validation', 'src/shared/schemas/validation.ts', []],
  ] as const)('is handed every member it reads of %s', async (specifier, peer, namespaces) => {
    const modules = await Promise.all(
      mapSources
        .filter((source) => source.startsWith('src/'))
        .map(async (file) => ({ file, source: await readFile(path.resolve(file), 'utf8') })),
    )
    const read = packageMembersRead(modules, specifier, namespaces)
    const given = handedOver?.[peer] ?? {}
    const handed = Object.keys(given).flatMap((name) =>
      namespaces.some((namespace) => namespace === name)
        ? Object.keys(Reflect.get(given, name) ?? {}).map((member) => `${name}.${member}`)
        : [name],
    )

    expect(read.unlisted).toEqual([])
    expect(handed.toSorted()).toEqual(read.names)
  })

  it('is handed exactly the members it reads of each source peer', async () => {
    const modules = await Promise.all(
      mapSources
        .filter((source) => source.startsWith('src/'))
        .map(async (file) => ({ file, source: await readFile(path.resolve(file), 'utf8') })),
    )
    const mismatched = Object.entries(handedOver ?? {})
      .filter(([peer]) => peer.startsWith('src/') && peer !== 'src/shared/schema.ts')
      .flatMap(([peer, given]) => {
        const read = sourcePeerMembersRead(modules, peer)
        const handed = Object.keys(given).toSorted()
        const exact = read.unlisted.length === 0 && read.names.join() === handed.join()
        return exact ? [] : [{ peer, read, handed }]
      })

    expect(mismatched).toEqual([])
  })

  // The hint a refused request carries is read only by the drivers, so no startup graph holds it.
  it('holds the credential hint and takes no credential texts from the main bundle', () => {
    expect(mapSources).toContain('src/main/services/source-control/provider-credential-hint.ts')
    expect(GITHUB_CHANGE_REQUESTS_PEER_SOURCES).not.toContain(
      'src/main/services/source-control/provider-credential-text.ts',
    )
  })

  it('lists every package peer the driver imports', () => {
    expect(Object.keys(handedOver ?? {}).filter((name) => !name.startsWith('src/'))).toEqual([
      ...GITHUB_CHANGE_REQUESTS_PEER_PACKAGES,
    ])
  })

  it("builds the CLI adapter of a repository for the main bundle's provider", () => {
    const repository = {
      provider: 'gitlab',
      host: 'gitlab.com',
      owner: 'acme',
      repository: 'app',
    } as const
    const provider = api?.createCliSourceControlProvider('gitlab', repository, {})

    expect(provider?.id).toBe('gitlab')
    expect(provider?.checkoutChangeRequest).toEqual(expect.any(Function))
  })

  it('builds the change-request service over the GitHub driver it holds', async () => {
    const github = api?.createGithubChangeRequests({
      fetch: async () => new Response('{}', { status: 599 }),
      credentialFor: async () => ({ ok: false, code: 'not-authenticated', message: 'none' }),
      onUnauthorized: () => undefined,
    })
    const service = api?.createChangeRequestService({ drivers: github ? [github.driver] : [] })
    const repository = { provider: 'github', host: 'github.com', owner: 'acme', repository: 'app' }

    expect(service?.providers()).toEqual(['github'])
    await expect(
      service?.viewer({ repository: { ...repository, provider: 'github' }, workingPath: '/work' }),
    ).resolves.toEqual({ ok: false, code: 'not-authenticated', message: 'none' })
  })
})
