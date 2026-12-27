import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadGitlabModule } from '../../src/main/adapters/source-control/gitlab-module/gitlab-module'
import { GITLAB_CHANGE_REQUEST_CAPABILITIES } from '../../src/main/adapters/source-control/gitlab-driver/gitlab-capabilities'
import { loadTanstackSourceModule } from '../../src/main/adapters/source-control/tanstack-source-module/tanstack-source-module'
import { TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES } from '../../src/main/adapters/source-control/tanstack-source-driver/tanstack-source-capabilities'
import type { ChangeRequestDriver } from '../../src/main/ports/change-request-driver'
import { capabilityGaps } from '../../src/main/services/source-control/change-request-service-registry'
import { sharedModuleCopyFailures } from '../main-bundle-lazy-modules'
import { packageMembersRead, sourcePeerMembersRead } from '../package-members-read'
import { GITLAB_LAZY_MODULE } from '../vite/gitlab-lazy-module'
import { MAIN_LAZY_MODULE_DEFINE } from '../vite/main-lazy-module-define'
import { buildMainLazyModule, type MainLazyModule } from '../vite/main-lazy-modules'
import { TANSTACK_SOURCE_LAZY_MODULE } from '../vite/tanstack-source-lazy-module'

/**
 * The TanStack Source and GitLab drivers as the main build emits them beside the main bundle
 * (ADR 0109), each loaded by its loader with the main bundle's own modules handed over.
 */

const requireFile = createRequire(import.meta.url)

interface Built {
  readonly mapSources: readonly string[]
  readonly handedOver: Readonly<Record<string, object>>
  readonly api: unknown
}

const built = new Map<string, Built>()
let outDir = ''

/** Requires the built file as the app does, keeping the peers the loader hands it. */
function recordingRuntime(exportName: string, record: (peers: Record<string, object>) => void) {
  return {
    requireFile: (file: string) => {
      const loaded: unknown = requireFile(file)
      const load: unknown =
        typeof loaded === 'object' && loaded !== null ? Reflect.get(loaded, exportName) : null
      if (typeof load !== 'function') return loaded
      return {
        [exportName]: (peers: Record<string, object>) => {
          record(peers)
          const api: unknown = Reflect.apply(load, loaded, [peers])
          return api
        },
      }
    },
    flushCompileCache: () => undefined,
    defer: () => undefined,
  }
}

async function build(
  module: MainLazyModule,
  exportName: string,
  load: (file: string, runtime: ReturnType<typeof recordingRuntime>) => Promise<unknown>,
) {
  await buildMainLazyModule(module, outDir, { define: MAIN_LAZY_MODULE_DEFINE })
  const map: unknown = JSON.parse(
    await readFile(path.join(outDir, `${module.fileName}.map`), 'utf8'),
  )
  const sources: unknown =
    typeof map === 'object' && map !== null ? Reflect.get(map, 'sources') : []
  let handedOver: Readonly<Record<string, object>> = {}
  const api = await load(
    path.join(outDir, module.fileName),
    recordingRuntime(exportName, (peers) => {
      handedOver = peers
    }),
  )
  built.set(module.fileName, {
    mapSources: (Array.isArray(sources) ? sources : [])
      .filter((source): source is string => typeof source === 'string')
      .map((source) => source.replace(/^(?:\.\.\/)+/u, '')),
    handedOver,
    api,
  })
}

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'provider-driver-lazy-modules-'))
  await build(TANSTACK_SOURCE_LAZY_MODULE, 'loadTanstackSource', loadTanstackSourceModule)
  await build(GITLAB_LAZY_MODULE, 'loadGitlab', loadGitlabModule)
}, 240_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

function builtOf(module: MainLazyModule) {
  const result = built.get(module.fileName)
  if (result === undefined) throw new Error(`${module.fileName} was not built`)
  return result
}

async function builtSources(mapSources: readonly string[]) {
  return Promise.all(
    mapSources
      .filter((source) => source.startsWith('src/'))
      .map(async (file) => ({ file, source: await readFile(path.resolve(file), 'utf8') })),
  )
}

/*
 * Each module, and the GitHub driver files it may hold: TanStack Source's files import the shared
 * `driverFailure` through github-driver-failure.ts, whose other code tree-shaking leaves out;
 * GitLab's import it from change-request-driver-support.ts, so its module holds none.
 */
const MODULES = [
  ['TanStack Source', TANSTACK_SOURCE_LAZY_MODULE, ['/github-driver-failure.ts']],
  ['GitLab', GITLAB_LAZY_MODULE, []],
] as const

describe.each(MODULES)('the emitted %s module', (_name, module, githubFiles) => {
  it('holds none of its peers and no package: the main bundle hands each over', () => {
    const { mapSources } = builtOf(module)
    expect(mapSources.filter((source) => !source.startsWith('src/'))).toEqual([])
    expect(
      sharedModuleCopyFailures(
        {
          emitted: new Set([module.fileName]),
          chunks: [{ file: 'index.js', modules: [...(module.peers?.sources ?? [])] }],
          read: () => JSON.stringify({ sources: mapSources }),
        },
        [module],
      ),
    ).toEqual([])
  })

  it('holds no other driver: only its own folder and the shared leaves', () => {
    const { mapSources } = builtOf(module)
    expect(
      mapSources.filter(
        (source) =>
          source.includes('/github-driver/') &&
          !githubFiles.some((file: string) => source.endsWith(file)),
      ),
    ).toEqual([])
    expect(mapSources.filter((source) => source.includes('/github-change-requests/'))).toEqual([])
  })

  // Rolldown leaves a member the main bundle did not hand over undefined, which fails only the
  // call that reads it. A namespace is handed over member by member.
  it.each([
    ['@openwaggle/ts-match', '@openwaggle/ts-match', []],
    ['effect/Result', 'effect/Result', []],
    ['@shared/schema', 'src/shared/schema.ts', ['Schema']],
  ] as const)('is handed every member it reads of %s', async (specifier, peer, namespaces) => {
    const { mapSources, handedOver } = builtOf(module)
    const modules = await Promise.all(
      mapSources
        .filter((source) => source.startsWith('src/'))
        .map(async (file) => ({ file, source: await readFile(path.resolve(file), 'utf8') })),
    )
    const read = packageMembersRead(modules, specifier, namespaces)
    const given = handedOver[peer] ?? {}
    const handed = Object.keys(given).flatMap((name) =>
      namespaces.some((namespace) => namespace === name)
        ? Object.keys(Reflect.get(given, name) ?? {}).map((member) => `${name}.${member}`)
        : [name],
    )

    expect(read.unlisted).toEqual([])
    expect(handed.toSorted()).toEqual(read.names)
  })

  // A whole namespace handed over keeps every export of the file in the main bundle, so a source
  // peer too is handed over with only the members the driver reads.
  it('is handed exactly the members it reads of each source peer', async () => {
    const { mapSources, handedOver } = builtOf(module)
    const modules = await builtSources(mapSources)
    const mismatched = (module.peers?.sources ?? []).flatMap((peer) => {
      const read = sourcePeerMembersRead(modules, peer)
      const handed = Object.keys(handedOver[peer] ?? {}).toSorted()
      const exact = read.unlisted.length === 0 && read.names.join() === handed.join()
      return exact ? [] : [{ peer, read, handed }]
    })

    expect(mismatched).toEqual([])
  })

  it('lists every package peer the driver imports', () => {
    expect(
      Object.keys(builtOf(module).handedOver).filter((name) => !name.startsWith('src/')),
    ).toEqual([...(module.peers?.packages ?? [])])
  })
})

describe('what the TanStack Source module takes from the startup graphs', () => {
  // Its driver reads no credential text: the hint a refused request carries loads with the GitHub
  // module (provider-credential-hint.ts), so the main bundle keeps no texts for it at start.
  it('takes no credential texts from the main bundle', () => {
    expect(TANSTACK_SOURCE_LAZY_MODULE.peers?.sources).not.toContain(
      'src/main/services/source-control/provider-credential-text.ts',
    )
  })
})

/** A built driver, as far as its id and capabilities show it. */
function isDriver(value: unknown): value is ChangeRequestDriver {
  return typeof value === 'object' && value !== null && 'id' in value && 'capabilities' in value
}

/**
 * The flags a built driver declares on without the method behind it. The service registers it
 * behind a proxy with every method, so only this keeps a flag from promising what it lacks.
 */
function builtGaps(driver: unknown) {
  return isDriver(driver) ? capabilityGaps(driver) : ['not a driver']
}

describe('the drivers the emitted modules build', () => {
  it('makes the TanStack Source driver with the capabilities the service registered', () => {
    const api = builtOf(TANSTACK_SOURCE_LAZY_MODULE).api
    const create: unknown =
      typeof api === 'object' && api !== null
        ? Reflect.get(api, 'createTanstackSourceChangeRequests')
        : null
    expect(typeof create).toBe('function')
    const made: unknown =
      typeof create === 'function'
        ? create({
            fetch: async () => new Response('{}', { status: 599 }),
            credentialFor: async () => ({ ok: false, code: 'not-authenticated', message: 'none' }),
            onUnauthorized: () => undefined,
          })
        : null
    const driver: unknown =
      typeof made === 'object' && made !== null ? Reflect.get(made, 'driver') : null

    expect(driver).toMatchObject({
      id: 'tanstack-source',
      capabilities: TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES,
    })
    expect(builtGaps(driver)).toEqual([])
  })

  it('makes the GitLab driver with the capabilities the service registered', () => {
    const api = builtOf(GITLAB_LAZY_MODULE).api
    const create: unknown =
      typeof api === 'object' && api !== null
        ? Reflect.get(api, 'createGitlabChangeRequests')
        : null
    expect(typeof create).toBe('function')
    const made: unknown =
      typeof create === 'function'
        ? create({
            glab: async () => ({ stdout: '', stderr: '', code: 1, missing: true }),
          })
        : null
    const driver: unknown =
      typeof made === 'object' && made !== null ? Reflect.get(made, 'driver') : null

    expect(driver).toMatchObject({ id: 'gitlab', capabilities: GITLAB_CHANGE_REQUEST_CAPABILITIES })
    expect(builtGaps(driver)).toEqual([])
  })
})
