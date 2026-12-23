import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import {
  buildMainLazyModules,
  bundledPeerModules,
  emitsMainLazyModules,
  lazyModuleWatchFiles,
  type MainLazyModule,
  mainLazyModulesPlugin,
  peerStandInId,
} from '../vite/main-lazy-modules'
import { bundledStandInFiles, lazyModuleStandInsPlugins } from '../vite/main-lazy-module-stand-ins'
import { WEB_ACCESS_LAZY_MODULE } from '../vite/web-access-lazy-module'

const PEERS = {
  packages: ['typebox', '@earendil-works/pi-ai', '@earendil-works/pi-ai/compat'],
  slot: '/repo/src/peers.ts',
  slotExport: 'peer',
}

const WITH_PEERS: MainLazyModule = {
  entry: '/repo/src/with-peers-entry.ts',
  fileName: 'with-peers.js',
  external: [],
  peers: PEERS,
  owns: ['with-peers'],
}

const WITHOUT_PEERS: MainLazyModule = {
  entry: '/repo/node_modules/plain/entry.mjs',
  fileName: 'plain.js',
  external: [],
  owns: ['plain'],
}

const STAND_INS = [
  {
    specifier: 'registry/lib/core.js',
    file: '/repo/node_modules/registry/lib/core.js',
    module: '/repo/src/registry-list.ts',
  },
]

/** The same on Windows: the build computes paths with backslashes, Vite writes ids with slashes. */
const WINDOWS_STAND_INS = [
  {
    specifier: 'registry/lib/core.js',
    file: 'C:\\repo\\node_modules\\registry\\lib\\core.js',
    module: 'C:\\repo\\src\\registry-list.ts',
  },
]

/** Built from a package's own entry: its core stays in the main bundle, its languages do not. */
const WITH_STAND_INS: MainLazyModule = {
  entry: '/repo/node_modules/registry/lib/index.js',
  fileName: 'registry-languages.js',
  external: [],
  owns: ['registry'],
  shares: ['lib/core.js'],
  standIns: STAND_INS,
  replaces: {
    specifiers: ['registry/lib/index.js'],
    loader: '/repo/src/registry-all-languages.ts',
  },
}

describe('a lazy module build', () => {
  it('resolves a listed peer specifier to its stand-in and leaves every other import alone', () => {
    expect(peerStandInId(PEERS, 'typebox')).toBe('\0openwaggle-lazy-module-peer:typebox')
    expect(peerStandInId(PEERS, '@earendil-works/pi-ai/compat')).toBe(
      '\0openwaggle-lazy-module-peer:@earendil-works/pi-ai/compat',
    )
    // A subpath is its own specifier: unlisted, it would be bundled, which the next check fails.
    expect(peerStandInId(PEERS, 'typebox/value')).toBeNull()
    expect(peerStandInId(PEERS, 'turndown')).toBeNull()
    expect(peerStandInId(PEERS, './local')).toBeNull()
  })

  it('finds the source of a peer package that was bundled anyway', () => {
    const modules = [
      '/repo/src/with-peers-entry.ts',
      '\0openwaggle-lazy-module-peer:typebox',
      '/repo/node_modules/.bun/typebox@1.0.0/node_modules/typebox/build/value/index.mjs',
      '/repo/node_modules/@earendil-works/pi-ai/dist/models.js',
      '/repo/node_modules/@earendil-works/pi-tui/dist/index.js',
      '/repo/node_modules/turndown/lib/turndown.cjs.js',
    ]

    expect(bundledPeerModules(PEERS, modules)).toEqual([
      '/repo/node_modules/.bun/typebox@1.0.0/node_modules/typebox/build/value/index.mjs',
      '/repo/node_modules/@earendil-works/pi-ai/dist/models.js',
    ])
    expect(bundledPeerModules(PEERS, modules.slice(0, 2))).toEqual([])
  })

  // The file's languages must land on the core the main bundle holds, not on a copy of its own.
  it('resolves an import of a file the main bundle keeps to its stand-in, however it is spelt', async () => {
    const [plugin] = lazyModuleStandInsPlugins('registry-languages.js', STAND_INS)
    const files: Record<string, string> = {
      './core': '/repo/node_modules/registry/lib/core.js',
      'registry/lib/core': '/repo/node_modules/registry/lib/core.js',
      // An id is not always written as the build computed the path.
      'registry/lib/core.js': '/repo/node_modules/registry//lib/core.js',
      './languages/a': '/repo/node_modules/registry/lib/languages/a.js',
    }
    const context = fromPartial<
      ThisParameterType<NonNullable<typeof plugin>['resolveId']['handler']>
    >({
      resolve: (source: string) => Promise.resolve({ id: files[source] ?? source }),
    })
    const resolve = (source: string) =>
      plugin?.resolveId.handler.call(
        context,
        source,
        '/repo/node_modules/registry/lib/index.js',
        fromPartial({}),
      )

    await expect(resolve('./core')).resolves.toBe('/repo/src/registry-list.ts')
    await expect(resolve('registry/lib/core')).resolves.toBe('/repo/src/registry-list.ts')
    await expect(resolve('registry/lib/core.js')).resolves.toBe('/repo/src/registry-list.ts')
    await expect(resolve('./languages/a')).resolves.toEqual({
      id: '/repo/node_modules/registry/lib/languages/a.js',
    })
    expect(lazyModuleStandInsPlugins('plain.js', undefined)).toEqual([])
  })

  // Vite writes an id with forward slashes on Windows, where the build computed the file with
  // backslashes. Missing the match there bundles a second core, and the Windows build fails.
  it('resolves an import to its stand-in on Windows, where an id has forward slashes', async () => {
    const [plugin] = lazyModuleStandInsPlugins('registry-languages.js', WINDOWS_STAND_INS)
    const files: Record<string, string> = {
      './core': 'C:/repo/node_modules/registry/lib/core.js',
      './languages/a': 'C:/repo/node_modules/registry/lib/languages/a.js',
    }
    const context = fromPartial<
      ThisParameterType<NonNullable<typeof plugin>['resolveId']['handler']>
    >({
      resolve: (source: string) => Promise.resolve({ id: files[source] ?? source }),
    })
    const resolve = (source: string) =>
      plugin?.resolveId.handler.call(
        context,
        source,
        'C:/repo/node_modules/registry/lib/index.js',
        fromPartial({}),
      )

    await expect(resolve('./core')).resolves.toBe('C:\\repo\\src\\registry-list.ts')
    await expect(resolve('./languages/a')).resolves.toEqual({
      id: 'C:/repo/node_modules/registry/lib/languages/a.js',
    })
    expect(
      bundledStandInFiles(WINDOWS_STAND_INS, [
        'C:/repo/node_modules/registry/lib/index.js',
        'C:/repo/node_modules/registry/lib/core.js',
      ]),
    ).toEqual(['C:/repo/node_modules/registry/lib/core.js'])
  })

  it('finds a file the main bundle keeps that was bundled anyway', () => {
    const modules = [
      '/repo/node_modules/registry/lib/index.js',
      '/repo/src/registry-list.ts',
      '/repo/node_modules/registry/lib/languages/a.js',
    ]

    expect(bundledStandInFiles(STAND_INS, modules)).toEqual([])
    expect(
      bundledStandInFiles(STAND_INS, [...modules, '/repo/node_modules/registry//lib/core.js']),
    ).toEqual(['/repo/node_modules/registry//lib/core.js'])
  })

  it('lists the web access peers the fork imports, so none is bundled twice', () => {
    expect(WEB_ACCESS_LAZY_MODULE.peers?.packages).toEqual([
      '@earendil-works/pi-ai',
      '@earendil-works/pi-ai/compat',
      '@earendil-works/pi-coding-agent',
      'typebox',
      'undici',
    ])
  })
})

describe('the main build', () => {
  it('emits lazy modules only beside the app index.js', () => {
    expect(emitsMainLazyModules(['index.js', 'index.js.map'])).toBe(true)
    expect(emitsMainLazyModules(['pi-main-bundle-smoke-entry.js'])).toBe(false)
    expect(emitsMainLazyModules([])).toBe(false)
  })

  // The nested builds are outside the main build's module graph: unwatched, a dev rebuild would
  // keep the old lazy file after an edit of its entry or of the peers it reads.
  it('watches the source files a lazy module is built from', () => {
    expect(lazyModuleWatchFiles([WITH_PEERS, WITHOUT_PEERS, WITH_STAND_INS])).toEqual([
      '/repo/src/with-peers-entry.ts',
      '/repo/src/peers.ts',
      '/repo/node_modules/plain/entry.mjs',
      '/repo/node_modules/registry/lib/index.js',
      '/repo/src/registry-list.ts',
    ])
  })

  // A stand-in's package can be Pi's dependency, not the app's, as highlight.js once was: the
  // loader's import of its file would not resolve, and must be the main bundle's copy, not a second.
  it("resolves a loader's import of a file the main bundle keeps to that file", () => {
    const plugin = mainLazyModulesPlugin([WITH_STAND_INS])
    const resolve = (source: string, importer: string) =>
      plugin.resolveId.handler.call(fromPartial({}), source, importer)

    expect(resolve('registry/lib/index.js', '/repo/node_modules/pi/highlight.js')).toBe(
      '/repo/src/registry-all-languages.ts',
    )
    expect(resolve('registry/lib/core.js', '/repo/src/registry-all-languages.ts')).toBe(
      '/repo/node_modules/registry/lib/core.js',
    )
    // An id is not always written as the build computed the path.
    expect(resolve('registry/lib/core.js', '/repo/src//registry-all-languages.ts')).toBe(
      '/repo/node_modules/registry/lib/core.js',
    )
    // Every other import is the resolver's.
    expect(resolve('./registry-module', '/repo/src/registry-all-languages.ts')).toBeNull()
    expect(resolve('registry/lib/core.js', '/repo/node_modules/pi/highlight.js')).toBeNull()
  })

  it('resolves the import of every loader of a module that replaces several groups', () => {
    const plugin = mainLazyModulesPlugin([
      {
        ...WITH_STAND_INS,
        replaces: [
          { specifiers: ['registry/lib/index.js'], loader: '/repo/src/registry-all-languages.ts' },
          { specifiers: ['registry/lib/extra.js'], loader: '/repo/src/registry-extra.ts' },
        ],
      },
    ])
    const resolve = (source: string, importer: string) =>
      plugin.resolveId.handler.call(fromPartial({}), source, importer)

    for (const loader of ['/repo/src/registry-all-languages.ts', '/repo/src/registry-extra.ts']) {
      expect(resolve('registry/lib/core.js', loader)).toBe(
        '/repo/node_modules/registry/lib/core.js',
      )
    }
    expect(resolve('registry/lib/core.js', '/repo/src/registry-other.ts')).toBeNull()
    // Each group's own specifiers resolve to that group's loader.
    expect(resolve('registry/lib/index.js', '/repo/src/registry-other.ts')).toBe(
      '/repo/src/registry-all-languages.ts',
    )
    expect(resolve('registry/lib/extra.js', '/repo/src/registry-other.ts')).toBe(
      '/repo/src/registry-extra.ts',
    )
  })

  it("resolves a loader's import on Windows, where the importer's id has forward slashes", () => {
    const plugin = mainLazyModulesPlugin([
      {
        ...WITH_STAND_INS,
        replaces: {
          specifiers: ['registry/lib/index.js'],
          loader: 'C:\\repo\\src\\registry-all-languages.ts',
        },
        standIns: WINDOWS_STAND_INS,
      },
    ])
    const resolve = (source: string, importer: string) =>
      plugin.resolveId.handler.call(fromPartial({}), source, importer)

    expect(resolve('registry/lib/core.js', 'C:/repo/src/registry-all-languages.ts')).toBe(
      'C:\\repo\\node_modules\\registry\\lib\\core.js',
    )
    expect(resolve('registry/lib/core.js', 'C:/repo/node_modules/pi/highlight.js')).toBeNull()
  })

  it('adds those files to the watch files of a main build when it starts', () => {
    const watched: string[] = []
    const plugin = mainLazyModulesPlugin([WITH_PEERS, WITHOUT_PEERS])

    plugin.buildStart.call(
      fromPartial<ThisParameterType<typeof plugin.buildStart>>({
        addWatchFile: (file: string) => {
          watched.push(file)
        },
      }),
    )

    expect(watched).toEqual(lazyModuleWatchFiles([WITH_PEERS, WITHOUT_PEERS]))
  })

  it('builds every lazy module into the output directory with the main build settings', async () => {
    const built: unknown[] = []
    const options = {
      define: { __FLAG__: 'true' },
      alias: [{ find: '@shared', replacement: '/s' }],
    }

    await buildMainLazyModules([WITH_PEERS, WITHOUT_PEERS], '/out/main', options, (...call) => {
      built.push(call)
      return Promise.resolve()
    })

    expect(built).toEqual([
      [WITH_PEERS, '/out/main', options],
      [WITHOUT_PEERS, '/out/main', options],
    ])
  })

  it('starts the builds together and reports a failure only once all have settled', async () => {
    const events: string[] = []
    const failure = new Error('with-peers.js bundles typebox')

    const outcome = buildMainLazyModules([WITH_PEERS, WITHOUT_PEERS], '/out/main', {}, (module) => {
      events.push(`start ${module.fileName}`)
      if (module === WITH_PEERS) return Promise.reject(failure)
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          events.push(`end ${module.fileName}`)
          resolve()
        }, 5)
      })
    })

    // Both started before either finished: a dev rebuild waits for the slowest, not their sum.
    expect(events).toEqual(['start with-peers.js', 'start plain.js'])
    await expect(outcome).rejects.toBe(failure)
    expect(events).toEqual(['start with-peers.js', 'start plain.js', 'end plain.js'])
  })
})
