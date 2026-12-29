import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AgentAuthorizationScopeKey } from '../../src/shared/types/agent-authorization-grants'
import {
  PULL_REQUEST_TOOLS_PEER_PACKAGES,
  PULL_REQUEST_TOOLS_PEER_SOURCES,
  type PullRequestToolsPeers,
} from '../../src/main/adapters/pi/pull-request-tools/pull-request-tools-module-file'
import { loadPullRequestToolsModule } from '../../src/main/adapters/pi/pull-request-tools/pull-request-tools-extension'
import { sharedModuleCopyFailures } from '../main-bundle-lazy-modules'
import { packageMembersRead, sourcePeerMembersRead } from '../package-members-read'
import { PULL_REQUEST_TOOLS_LAZY_MODULE } from '../vite/pull-request-tools-lazy-module'
import { MAIN_LAZY_MODULE_DEFINE } from '../vite/main-lazy-module-define'
import { buildMainLazyModule } from '../vite/main-lazy-modules'

/**
 * The pull request tools as the main build emits them beside the main bundle
 * (scripts/vite/pull-request-tools-lazy-module.ts), loaded by their loader with the main bundle's
 * own modules handed over.
 */
const FILE = PULL_REQUEST_TOOLS_LAZY_MODULE.fileName

let outDir = ''
let mapSources: readonly string[] = []
let handedOver: PullRequestToolsPeers | null = null
let api: Awaited<ReturnType<typeof loadPullRequestToolsModule>> | null = null

const requireFile = createRequire(import.meta.url)

/** Runs one of the module's channels to its Exit; its effects are the main bundle's Effect's. */
function runExit(effect: Effect.Effect<unknown, unknown>) {
  return Effect.runPromise(Effect.exit(effect))
}

/** Requires the built file as the app does, keeping the peers the loader hands it. */
const RECORDING_RUNTIME = {
  requireFile: (file: string) => {
    const loaded: unknown = requireFile(file)
    const load: unknown =
      typeof loaded === 'object' && loaded !== null
        ? Reflect.get(loaded, 'loadPullRequestTools')
        : null
    if (typeof load !== 'function') return loaded
    return {
      loadPullRequestTools: (peers: PullRequestToolsPeers) => {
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
  outDir = await mkdtemp(path.resolve('.tmp', 'pull-request-tools-lazy-module-'))
  await buildMainLazyModule(PULL_REQUEST_TOOLS_LAZY_MODULE, outDir, {
    define: MAIN_LAZY_MODULE_DEFINE,
  })
  const map: unknown = JSON.parse(await readFile(path.join(outDir, `${FILE}.map`), 'utf8'))
  const sources: unknown =
    typeof map === 'object' && map !== null ? Reflect.get(map, 'sources') : []
  mapSources = (Array.isArray(sources) ? sources : [])
    .filter((source): source is string => typeof source === 'string')
    .map((source) => source.replace(/^(?:\.\.\/)+/u, ''))
  api = await loadPullRequestToolsModule(path.join(outDir, FILE), RECORDING_RUNTIME)
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

describe('the emitted pull request tools module', () => {
  it('holds none of its peers and no package: the main bundle hands each over', () => {
    expect(mapSources.filter((source) => !source.startsWith('src/'))).toEqual([])
    expect(
      sharedModuleCopyFailures(
        {
          emitted: new Set([FILE]),
          chunks: [{ file: 'index.js', modules: [...PULL_REQUEST_TOOLS_PEER_SOURCES] }],
          read: () => JSON.stringify({ sources: mapSources }),
        },
        [PULL_REQUEST_TOOLS_LAZY_MODULE],
      ),
    ).toEqual([])
  })

  // Rolldown leaves a member the main bundle did not hand over undefined, which fails only the
  // tool call that reads it.
  it.each([
    ['@openwaggle/ts-match', '@openwaggle/ts-match'],
    ['effect/Clock', 'effect/Clock'],
    ['effect/Context', 'effect/Context'],
    ['effect/Effect', 'effect/Effect'],
    ['effect/FileSystem', 'effect/FileSystem'],
    ['effect/Layer', 'effect/Layer'],
    ['effect/Redacted', 'effect/Redacted'],
    ['effect/sql/SqlClient', 'effect/sql/SqlClient'],
    ['typebox/value', 'typebox/value'],
    ['@shared/schema', 'src/shared/schema.ts'],
    ['@shared/schemas/source-control', 'src/shared/schemas/source-control.ts'],
    ['@shared/schemas/linked-change-request', 'src/shared/schemas/linked-change-request.ts'],
    ['@shared/schemas/validation', 'src/shared/schemas/validation.ts'],
    ['@shared/session-title', 'src/shared/session-title.ts'],
    ['@shared/types/brand', 'src/shared/types/brand.ts'],
    ['@shared/types/session-lifecycle', 'src/shared/types/session-lifecycle.ts'],
    ['@shared/types/agent-authorization-grants', 'src/shared/types/agent-authorization-grants.ts'],
  ] as const)('is handed every member it reads of %s', async (specifier, peer) => {
    const modules = await Promise.all(
      mapSources
        .filter((source) => source.startsWith('src/'))
        .map(async (file) => ({ file, source: await readFile(path.resolve(file), 'utf8') })),
    )
    const read = packageMembersRead(modules, specifier, [])

    expect(read.unlisted).toEqual([])
    expect(Object.keys(handedOver?.[peer] ?? {}).toSorted()).toEqual(read.names)
  })

  // A whole namespace handed over keeps every export of the file in the main bundle.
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

  it('lists every package peer the tools import', () => {
    expect(Object.keys(handedOver ?? {}).filter((name) => !name.startsWith('src/'))).toEqual([
      ...PULL_REQUEST_TOOLS_PEER_PACKAGES,
    ])
  })

  it('exposes the entries the tools call', () => {
    expect(typeof api?.runPullRequestTool).toBe('function')
    expect(typeof api?.readSourceControlStatus).toBe('function')
    expect(typeof api?.configureSessionSourceControl).toBe('function')
    expect(typeof api?.runChangeRequestPageRead).toBe('function')
    expect(typeof api?.runChangeRequestPageChannel).toBe('function')
    expect(typeof api?.checkoutChangeRequestWithGit).toBe('function')
  })

  // Only Work on this and a TanStack Source checkout run these Git steps, so the main bundle
  // starts without them and hands over what they read.
  it("holds Work on this's head fetch and the Git checkout, not the main bundle", () => {
    expect(mapSources).toEqual(
      expect.arrayContaining([
        'src/main/services/git/change-request-work-on-head.ts',
        'src/main/services/git/change-request-git-checkout.ts',
      ]),
    )
    expect(Object.keys(handedOver ?? {})).not.toContain(
      'src/main/services/git/change-request-work-on-head.ts',
    )
  })

  it("keeps, finds and revokes an approval in this machine's file through the peers", async () => {
    const grants = api?.pullRequestGrants(await mkdtemp(path.join(outDir, 'grants-')))
    const write: AgentAuthorizationScopeKey = {
      requester: 'Pull requests',
      requesterId: 'openwaggle:pull-requests',
      capability: 'actions.execute',
      resource: 'comment:github.com/OpenWaggle/OpenWaggle#12',
    }
    const standing = { ...write, resource: 'comment:github.com/OpenWaggle/OpenWaggle' }

    await grants?.keep('project', 'session', write, () => undefined)

    await expect(grants?.find(write, [])).resolves.toMatchObject({
      source: 'machine',
      grant: standing,
    })
    await expect(grants?.revoke(standing)).resolves.toBe(true)
    await expect(grants?.list()).resolves.toEqual([])
  })

  it("reads a section by a request's URL only on a host Settings make GitHub", async () => {
    const backend = (hostProviders: Record<string, 'github'>) =>
      fromPartial<Parameters<NonNullable<typeof api>['runChangeRequestPageRead']>[2]>({
        access: () => ({
          read: async () => ({
            sourceControlHostProviders: hostProviders,
            sourceControlDetectedHostProviders: {},
          }),
        }),
        service: () => ({ use: async () => ({ ok: true, value: 'checks read' }) }),
      })
    const target = { url: 'https://code.example.com/acme/app/pull/7' }
    const read = (section: string, hostProviders: Record<string, 'github'>) => {
      const effect = api?.runChangeRequestPageRead(
        'change-request:read',
        [target, section],
        backend(hostProviders),
      )
      return effect === undefined ? Promise.reject(new Error('no module')) : runExit(effect)
    }

    await expect(read('checks', {})).resolves.toMatchObject({
      _tag: 'Success',
      value: { outcome: { ok: false, code: 'unsupported' } },
    })
    await expect(read('checks', { 'code.example.com': 'github' })).resolves.toMatchObject({
      _tag: 'Success',
      value: { section: 'checks', outcome: { ok: true, value: 'checks read' } },
    })
    // The section is decoded in the module, so the main bundle holds no schema of it.
    await expect(read('everything', {})).resolves.toMatchObject({ _tag: 'Failure' })
  })
})
