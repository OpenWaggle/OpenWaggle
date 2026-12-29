import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  type HostBrowserApi,
  loadHostBrowserModule,
} from '../../src/main/adapters/host-browser/host-browser-module'
import {
  HOST_BROWSER_PEER_PACKAGES,
  HOST_BROWSER_PEER_SOURCES,
  type HostBrowserPeers,
} from '../../src/main/adapters/host-browser/host-browser-module-file'
import * as installPaths from '../../src/main/adapters/host-browser/host-browser-install-paths'
import * as logger from '../../src/main/logger'
import * as browserPreviewAutomationPort from '../../src/main/ports/browser-preview-automation-service'
import type { SettingsServiceShape } from '../../src/main/services/settings-service'
import { sharedModuleCopyFailures } from '../main-bundle-lazy-modules'
import { packageMembersRead } from '../package-members-read'
import { HOST_BROWSER_LAZY_MODULE } from '../vite/host-browser-lazy-module'
import { MAIN_LAZY_MODULE_DEFINE } from '../vite/main-lazy-module-define'
import { buildMainLazyModule } from '../vite/main-lazy-modules'

/**
 * The Session Host browser as the main build emits it beside the main bundle
 * (scripts/vite/host-browser-lazy-module.ts), loaded by its loader with the main bundle's own
 * modules handed over. Built inside the checkout, as beside the main bundle.
 */
const FILE = HOST_BROWSER_LAZY_MODULE.fileName

/**
 * The shared state: the refused-action error class the agent tools read, the notices service they
 * provide, one logger and one set of install folder names per process.
 */
const SHARED_STATE = {
  'src/main/ports/browser-preview-automation-service.ts': browserPreviewAutomationPort,
  'src/main/logger.ts': logger,
  'src/main/adapters/host-browser/host-browser-install-paths.ts': installPaths,
} as const
const SHARED_STATE_SOURCES = Object.keys(SHARED_STATE)

let outDir = ''
let mapSources: readonly string[] = []
let handedOver: HostBrowserPeers | null = null
let api: HostBrowserApi | null = null

const requireFile = createRequire(import.meta.url)

/** Requires the built file as the app does, keeping the peers the loader hands it. */
const RECORDING_RUNTIME = {
  requireFile: (file: string) => {
    const loaded: unknown = requireFile(file)
    const load: unknown =
      typeof loaded === 'object' && loaded !== null ? Reflect.get(loaded, 'loadHostBrowser') : null
    if (typeof load !== 'function') return loaded
    return {
      loadHostBrowser: (peers: HostBrowserPeers) => {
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
  outDir = await mkdtemp(path.resolve('.tmp', 'host-browser-lazy-module-'))
  await buildMainLazyModule(HOST_BROWSER_LAZY_MODULE, outDir, { define: MAIN_LAZY_MODULE_DEFINE })
  const map: unknown = JSON.parse(await readFile(path.join(outDir, `${FILE}.map`), 'utf8'))
  const sources: unknown =
    typeof map === 'object' && map !== null ? Reflect.get(map, 'sources') : []
  mapSources = (Array.isArray(sources) ? sources : [])
    .filter((source): source is string => typeof source === 'string')
    .map((source) => source.replace(/^(?:\.\.\/)+/u, ''))
  api = await loadHostBrowserModule(path.join(outDir, FILE), RECORDING_RUNTIME)
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

function loadedApi() {
  if (api === null) throw new Error(`${FILE} was not loaded.`)
  return api
}

describe('the emitted Session Host browser module', () => {
  // A copy of the port in the lazy file would be a second refused-action class and a second
  // notices service: the agent tools would neither recognize its refusals nor reach its notices.
  it.each(SHARED_STATE_SOURCES)('holds no copy of %s', (source) => {
    expect(mapSources).not.toContain(source)
  })

  it('holds the headless browser, its download and setup', () => {
    expect(mapSources).toEqual(
      expect.arrayContaining([
        'src/main/adapters/host-browser/headless-browser-pool.ts',
        'src/main/adapters/host-browser/playwright-browser-installer.ts',
        'src/main/adapters/host-browser/host-browser-setup.ts',
      ]),
    )
  })

  it('holds none of its peers and no package: the main bundle hands each over', () => {
    expect(mapSources.filter((source) => !source.startsWith('src/'))).toEqual([])
    expect(
      sharedModuleCopyFailures(
        {
          emitted: new Set([FILE]),
          chunks: [{ file: 'index.js', modules: [...HOST_BROWSER_PEER_SOURCES] }],
          read: () => JSON.stringify({ sources: mapSources }),
        },
        [HOST_BROWSER_LAZY_MODULE],
      ),
    ).toEqual([])
  })

  it.each(Object.entries(SHARED_STATE))("is handed the main bundle's own %s", (source, own) => {
    expect(Reflect.get(handedOver ?? {}, source)).toBe(own)
  })

  // Rolldown leaves a member the main bundle did not hand over undefined, which fails only the
  // call that reads it. Each package peer is handed over member by member.
  it.each(HOST_BROWSER_PEER_PACKAGES)(
    'is handed every member it reads of %s',
    async (specifier) => {
      const modules = await Promise.all(
        mapSources
          .filter((source) => source.startsWith('src/'))
          .map((source) => source.split('?', 1)[0] ?? source)
          .map(async (file) => ({ file, source: await readFile(path.resolve(file), 'utf8') })),
      )
      const read = packageMembersRead(modules, specifier, [])

      expect(read.unlisted).toEqual([])
      expect(Object.keys(handedOver?.[specifier] ?? {}).toSorted()).toEqual(read.names)
    },
  )

  it('lists every package peer it imports', () => {
    expect(Object.keys(handedOver ?? {}).filter((name) => !name.startsWith('src/'))).toEqual([
      ...HOST_BROWSER_PEER_PACKAGES,
    ])
  })
})

describe('the headless browser from the emitted module', () => {
  // The refusal the agent tools recognize is the main bundle's own class, not a copy.
  it("refuses a recording with the main bundle's refused-action error", async () => {
    const settings = fromPartial<SettingsServiceShape>({
      get: () => Effect.succeed({ ...DEFAULT_SETTINGS, enableAgentBrowserAccess: true }),
    })
    const error = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const browser = yield* loadedApi().makeHostHeadlessBrowser({
            root: path.join(outDir, 'host-browser'),
            settings,
          })
          return yield* Effect.flip(
            browser.service.startRecording(
              { sessionId: fromPartial('session-1'), workingPath: outDir },
              {},
            ),
          )
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
    )

    expect(error).toBeInstanceOf(browserPreviewAutomationPort.BrowserPreviewActionRefusedError)
  })

  it('answers openwaggle browser help from the emitted file', async () => {
    const written: string[] = []
    const exitCode = await Effect.runPromise(
      loadedApi()
        .runBrowserCli(['help'], {
          root: path.join(outDir, 'host-browser'),
          write: async (text) => {
            written.push(text)
          },
          writeError: (text) => {
            written.push(text)
          },
        })
        .pipe(Effect.provide(NodeServices.layer)),
    )

    expect({ exitCode, usage: written.join('') }).toEqual({
      exitCode: 0,
      usage: expect.stringContaining('openwaggle browser setup [--dry-run]'),
    })
  })
})
