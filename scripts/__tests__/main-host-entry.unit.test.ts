import { fromPartial } from '@total-typescript/shoehorn'
import type { InlineConfig, ResolvedConfig } from 'vite'
import { describe, expect, it } from 'vitest'
import {
  CLI_BOOT_FILE_NAME,
  CLI_MAIN_FILE_NAME,
  HOST_BOOT_FILE_NAME,
  HOST_MAIN_FILE_NAME,
} from '../../src/main/host-main-file'
import {
  MAIN_CLI_BOOT_ENTRY,
  MAIN_CLI_ENTRY,
  MAIN_HOST_BOOT_ENTRY,
  MAIN_HOST_ENTRY,
  mainHostBootBuildConfig,
  mainHostBuildConfig,
  mainHostEntryPlugin,
} from '../vite/main-host-entry'
import { HOST_BUNDLE_DEFINE } from '../vite/main-lazy-module-define'

const DEFINE = { __OW_BUILD_CHANNEL__: '"dev"' }
const ALIAS = [{ find: '@shared', replacement: '/repo/src/shared' }]

function resolvedMainConfig() {
  return fromPartial<ResolvedConfig>({
    root: '/repo',
    define: DEFINE,
    resolve: fromPartial({ alias: ALIAS }),
    build: fromPartial({ outDir: 'out/main' }),
  })
}

async function runPlugin(writtenFiles: readonly string[]) {
  const builds: InlineConfig[] = []
  const plugin = mainHostEntryPlugin(async (config) => {
    builds.push(config)
  })
  plugin.configResolved.call(fromPartial({}), resolvedMainConfig())
  const bundle = Object.fromEntries(writtenFiles.map((file) => [file, fromPartial({})]))
  await plugin.writeBundle.call(fromPartial({}), fromPartial({}), bundle)
  return builds
}

describe('the Session Host Node entry build', () => {
  it('builds host-main.js beside the main bundle with its define, aliases and resolution', async () => {
    const [config, boot] = await runPlugin(['index.js', 'index.js.map'])
    expect(boot?.build?.ssr).toBe(MAIN_HOST_BOOT_ENTRY)
    expect(config?.define).toEqual({ ...DEFINE, __OW_WITHOUT_WINDOW__: 'true' })
    expect(config?.resolve?.alias).toBe(ALIAS)
    expect(config?.ssr).toEqual({ noExternal: true, target: 'node' })
    expect(config?.build).toMatchObject({
      ssr: MAIN_HOST_ENTRY,
      outDir: '/repo/out/main',
      emptyOutDir: false,
      minify: true,
      sourcemap: 'hidden',
      rolldownOptions: {
        external: ['electron'],
        output: {
          format: 'cjs',
          entryFileNames: HOST_MAIN_FILE_NAME,
          codeSplitting: false,
          keepNames: true,
        },
      },
    })
    // Lazy modules, externals and Pi's terminal UI resolve as they do in the main bundle.
    expect(
      (config?.plugins ?? []).map((plugin) =>
        plugin !== null && typeof plugin === 'object' && 'name' in plugin ? plugin.name : null,
      ),
    ).toEqual([
      'openwaggle:host-refuses-electron',
      'openwaggle:node-builtins',
      'openwaggle:lazy-external-requires',
      'openwaggle:frame-runtime-import',
      'vite:rolldown-external-fix',
      'openwaggle:main-lazy-modules',
      'openwaggle:pi-interactive-main',
    ])
  })

  // Performance Gate on PR #640: a Host started from host-main.js compiled it from source each time.
  it("builds the Host's boot entry as a small file of its own, refusing electron", () => {
    const config = mainHostBootBuildConfig({ outDir: '/out', define: DEFINE, alias: ALIAS })

    expect(config.define).toBe(DEFINE)
    expect(config.build).toMatchObject({
      ssr: MAIN_HOST_BOOT_ENTRY,
      outDir: '/out',
      minify: true,
      rolldownOptions: {
        external: ['electron'],
        output: { format: 'cjs', entryFileNames: HOST_BOOT_FILE_NAME, codeSplitting: false },
      },
    })
    expect(
      (config.plugins ?? []).map((plugin) =>
        plugin !== null && typeof plugin === 'object' && 'name' in plugin ? plugin.name : null,
      ),
    ).toEqual(['openwaggle:host-refuses-electron'])
  })

  // ADR 0095: a server runs `openwaggle` on Node, with the Host's resolution and no Electron.
  it("builds the standalone build's commands and their boot entry as the Host's", async () => {
    const [, , cli, cliBoot, ...others] = await runPlugin(['index.js'])
    expect(others).toEqual([])

    expect(cli?.plugins).toHaveLength(7)
    expect(cli?.build).toMatchObject({
      ssr: MAIN_CLI_ENTRY,
      outDir: '/repo/out/main',
      rolldownOptions: { external: ['electron'], output: { entryFileNames: CLI_MAIN_FILE_NAME } },
    })
    expect(cliBoot?.build).toMatchObject({
      ssr: MAIN_CLI_BOOT_ENTRY,
      rolldownOptions: { output: { entryFileNames: CLI_BOOT_FILE_NAME } },
    })
  })

  it("tells the Host's and the commands' bundles what neither ever runs", async () => {
    const [host, hostBoot, cli, cliBoot] = await runPlugin(['index.js'])

    // The app's own bundle runs a window and serves a Host: the main build spreads these.
    expect(HOST_BUNDLE_DEFINE).toEqual({
      __OW_STANDALONE_COMMANDS__: 'false',
      __OW_WITHOUT_WINDOW__: 'false',
    })
    expect(host?.define).toEqual({ ...DEFINE, __OW_WITHOUT_WINDOW__: 'true' })
    expect(cli?.define).toEqual({
      ...DEFINE,
      __OW_STANDALONE_COMMANDS__: 'true',
      __OW_WITHOUT_WINDOW__: 'true',
    })
    expect(hostBoot?.define).toBe(DEFINE)
    expect(cliBoot?.define).toBe(DEFINE)
  })

  it('builds nothing after a build that did not write the app bundle', async () => {
    expect(await runPlugin(['pi-main-bundle-smoke.js'])).toEqual([])
  })

  it('takes another entry for a build of its own', () => {
    expect(
      mainHostBuildConfig({ outDir: '/out', define: {}, alias: [], entry: '/repo/x.ts' }).build
        ?.ssr,
    ).toBe('/repo/x.ts')
  })
})
