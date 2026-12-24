import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { parseSync } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { snapshotFetchGlobals } from '../../src/main/adapters/network-proxy/__tests__/host-proxy.test-support'
import { loadNetworkProxyModule } from '../../src/main/adapters/network-proxy/network-proxy-module'
import {
  NETWORK_PROXY_PEER_SOURCES,
  type NetworkProxyPeers,
} from '../../src/main/adapters/network-proxy/network-proxy-module-file'
import * as undici from '../../src/main/adapters/undici/undici'
import * as hostProxyEnvironment from '../../src/main/host-proxy-environment'
import * as logger from '../../src/main/logger'
import { sharedModuleCopyFailures } from '../main-bundle-lazy-modules'
import { packageMembersRead } from '../package-members-read'
import { MAIN_LAZY_MODULE_DEFINE } from '../vite/main-lazy-module-define'
import { buildMainLazyModule } from '../vite/main-lazy-modules'
import { NETWORK_PROXY_LAZY_MODULE } from '../vite/network-proxy-lazy-module'

/**
 * The network proxy module as the main build emits it beside the main bundle
 * (scripts/vite/network-proxy-lazy-module.ts), loaded by its loader with the main bundle's own
 * modules handed over. Built inside the checkout, as beside the main bundle.
 */
const FILE = NETWORK_PROXY_LAZY_MODULE.fileName

/**
 * The shared state: one record of what was written into the environment (the Session Host's child
 * environment reads it), one logger and one undici per process.
 */
const SHARED_STATE = {
  'src/main/host-proxy-environment.ts': hostProxyEnvironment,
  'src/main/logger.ts': logger,
  'src/main/adapters/undici/undici.ts': undici,
} as const

type NetworkProxyApi = Awaited<ReturnType<typeof loadNetworkProxyModule>>

let outDir = ''
let mapSources: readonly string[] = []
let handedOver: NetworkProxyPeers | null = null
let api: NetworkProxyApi | null = null
let restoreFetchGlobals: () => void = () => undefined

const requireFile = createRequire(import.meta.url)

/** Requires the built file as the app does, keeping the peers the loader hands it. */
const RECORDING_RUNTIME = {
  requireFile: (file: string) => {
    const loaded: unknown = requireFile(file)
    const load: unknown =
      typeof loaded === 'object' && loaded !== null ? Reflect.get(loaded, 'loadNetworkProxy') : null
    if (typeof load !== 'function') return loaded
    return {
      loadNetworkProxy: (peers: NetworkProxyPeers) => {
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
  restoreFetchGlobals = snapshotFetchGlobals()
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'network-proxy-lazy-module-'))
  await buildMainLazyModule(NETWORK_PROXY_LAZY_MODULE, outDir, { define: MAIN_LAZY_MODULE_DEFINE })
  const map: unknown = JSON.parse(await readFile(path.join(outDir, `${FILE}.map`), 'utf8'))
  const sources: unknown =
    typeof map === 'object' && map !== null ? Reflect.get(map, 'sources') : []
  mapSources = (Array.isArray(sources) ? sources : [])
    .filter((source): source is string => typeof source === 'string')
    .map((source) => source.replace(/^(?:\.\.\/)+/u, ''))
  api = await loadNetworkProxyModule(path.join(outDir, FILE), RECORDING_RUNTIME)
}, 120_000)

afterAll(async () => {
  restoreFetchGlobals()
  await rm(outDir, { recursive: true, force: true })
})

function loadedApi() {
  if (api === null) throw new Error(`${FILE} was not loaded.`)
  return api
}

/** The source peer an import of `request` from `file` reaches, or null when it is none. */
function sourcePeerOf(file: string, request: string) {
  if (!request.startsWith('.')) return null
  const base = path.join(path.dirname(file), request)
  return NETWORK_PROXY_PEER_SOURCES.find((peer) => peer === `${base}.ts`) ?? null
}

describe('the emitted network proxy module', () => {
  it.each(Object.keys(SHARED_STATE))('holds no copy of %s', (source) => {
    expect(mapSources).not.toContain(source)
  })

  it('holds the dispatcher, the resolver and the Settings writer', () => {
    expect(mapSources).toEqual(
      expect.arrayContaining([
        'src/main/adapters/network-proxy/host-proxy-dispatcher.ts',
        'src/main/adapters/network-proxy/host-proxy-resolve.ts',
        'src/main/adapters/network-proxy/network-proxy-settings.ts',
      ]),
    )
  })

  it('holds none of its peers and no package: the main bundle hands each over', () => {
    expect(mapSources.filter((source) => !source.startsWith('src/'))).toEqual([])
    expect(
      sharedModuleCopyFailures(
        {
          emitted: new Set([FILE]),
          chunks: [{ file: 'index.js', modules: [...NETWORK_PROXY_PEER_SOURCES] }],
          read: () => JSON.stringify({ sources: mapSources }),
        },
        [NETWORK_PROXY_LAZY_MODULE],
      ),
    ).toEqual([])
  })

  it.each(Object.entries(SHARED_STATE))(
    "is handed the main bundle's own members of %s",
    (source, own) => {
      const given: object = Reflect.get(handedOver ?? {}, source) ?? {}
      for (const [name, value] of Object.entries(given)) {
        expect(value).toBe(Reflect.get(own, name))
      }
    },
  )

  // A name a module of the file imports from a source peer and the main bundle did not hand over
  // would be undefined in the one call that reads it, with no build error.
  it('is handed every name it imports of each source peer', async () => {
    const read = new Map<string, Set<string>>()
    const unlisted: string[] = []
    for (const file of mapSources.filter((source) => source.startsWith('src/'))) {
      const module = { file, source: await readFile(path.resolve(file), 'utf8') }
      const { module: record } = parseSync(file, module.source, { sourceType: 'module' })
      for (const { moduleRequest, entries } of record.staticImports) {
        const peer = sourcePeerOf(file, moduleRequest.value)
        if (peer === null || entries.every((entry) => entry.isType)) continue
        const uses = packageMembersRead([module], moduleRequest.value)
        unlisted.push(...uses.unlisted)
        read.set(peer, new Set([...(read.get(peer) ?? []), ...uses.names]))
      }
    }
    const missing = [...read].flatMap(([peer, names]) =>
      [...names]
        .filter((name) => !Object.hasOwn(Reflect.get(handedOver ?? {}, peer) ?? {}, name))
        .map((name) => `${peer}: ${name}`),
    )

    expect(unlisted).toEqual([])
    expect(missing).toEqual([])
  })
})

describe('a proxy applied by the emitted module', () => {
  it("writes the setting's proxy where the main bundle's record finds the user's values", async () => {
    const environment: Record<string, string | undefined> = { HTTPS_PROXY: 'http://user.example:1' }

    await loadedApi().applyHostProxy('proxy.example:3128', environment, null)

    expect(environment).toMatchObject({
      HTTPS_PROXY: 'http://proxy.example:3128',
      no_proxy: 'localhost,127.0.0.1,::1',
    })
    expect(hostProxyEnvironment.withUserProxyEnvironment(environment)).toEqual({
      HTTPS_PROXY: 'http://user.example:1',
    })
    await loadedApi().applyHostProxy(undefined, environment, null)
    expect(environment).toEqual({ HTTPS_PROXY: 'http://user.example:1' })
  })
})
