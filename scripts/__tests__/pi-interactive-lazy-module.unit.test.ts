import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { PI_INTERACTIVE_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import { PI_INTERACTIVE_PEER_PACKAGES } from '../../src/main/adapters/pi/interactive/pi-interactive-module-file'
import { MAIN_LAZY_MODULES } from '../vite/main-lazy-modules'
import { NODE_BUILTIN_MODULES } from '../vite/node-builtins'
import {
  distFileOf,
  PI_INTERACTIVE_LAZY_MODULE,
  PI_INTERACTIVE_OWNED_PACKAGES,
  PI_INTERACTIVE_PLAN,
  peerSource,
  piInteractiveModulePlugin,
  rootExportsSource,
  unplacedPackages,
} from '../vite/pi-interactive-lazy-module'
import type { PiInteractivePlan } from '../vite/pi-interactive-plan'

const DIST = '/repo/node_modules/pi/dist'

const PLAN: PiInteractivePlan = {
  rootExports: [
    { start: 0, end: 0, file: 'main.js', names: ['main'] },
    { start: 0, end: 0, file: 'modes/index.js', names: ['InteractiveMode', 'runPrintMode'] },
  ],
  owned: ['main.js', 'modes/index.js'],
  shared: ['config.js', 'modes/interactive/theme/theme.js'],
  imported: ['@earendil-works/pi-tui', 'node:fs'],
}

function isNodeBuiltin(request: string) {
  return request.startsWith('node:') || NODE_BUILTIN_MODULES.includes(request)
}

describe("Pi's terminal UI as a main lazy module", () => {
  it('is emitted beside the main bundle as pi-interactive-module.js', () => {
    expect(MAIN_LAZY_MODULES).toContain(PI_INTERACTIVE_LAZY_MODULE)
    expect(PI_INTERACTIVE_LAZY_MODULE.fileName).toBe(PI_INTERACTIVE_MODULE_FILE_NAME)
  })

  // The split of the installed Pi: what OpenWaggle runs stays, Pi's own terminal UI and CLI go.
  it("owns Pi's terminal UI and CLI, and none of what an OpenWaggle Session runs", () => {
    const { owned } = PI_INTERACTIVE_PLAN

    expect(owned).toEqual(
      expect.arrayContaining([
        'main.js',
        'modes/interactive/interactive-mode.js',
        'modes/interactive/components/index.js',
        'modes/rpc/rpc-mode.js',
      ]),
    )
    for (const kept of [
      'index.js',
      'core/agent-session.js',
      'core/sdk.js',
      'core/extensions/loader.js',
      'modes/interactive/theme/theme.js',
    ]) {
      expect(owned).not.toContain(kept)
    }
    expect(PI_INTERACTIVE_LAZY_MODULE.ownsFiles).toEqual({
      package: '@earendil-works/pi-coding-agent',
      files: owned.map((file) => `dist/${file}`),
    })
  })

  it("names every export of Pi's index that the file holds", () => {
    const names = PI_INTERACTIVE_PLAN.rootExports.flatMap((root) => root.names)

    expect(names).toEqual(
      expect.arrayContaining(['main', 'InteractiveMode', 'runRpcMode', 'CustomEditor', 'keyHint']),
    )
    expect(names).not.toContain('createAgentSession')
    expect(new Set(names).size).toBe(names.length)
  })

  // A package on neither list would be bundled into the file, and be in a process twice if the
  // main bundle holds it too; one on a list Pi no longer imports is a peer the bundle keeps for
  // nothing.
  it("places every package Pi's terminal UI imports, and lists none it does not import", () => {
    const packages = PI_INTERACTIVE_PLAN.imported.filter((request) => !isNodeBuiltin(request))

    expect(unplacedPackages(PI_INTERACTIVE_PLAN)).toEqual([])
    expect([...PI_INTERACTIVE_PEER_PACKAGES, ...PI_INTERACTIVE_OWNED_PACKAGES].toSorted()).toEqual(
      packages,
    )
    expect(PI_INTERACTIVE_LAZY_MODULE).toMatchObject({
      owns: PI_INTERACTIVE_OWNED_PACKAGES,
      peers: { packages: PI_INTERACTIVE_PEER_PACKAGES },
      external: [],
    })
  })

  it('reports a package that is neither a peer nor owned, and no Node built-in', () => {
    expect(unplacedPackages({ ...PLAN, imported: ['left-pad', 'fs', 'node:os', 'chalk'] })).toEqual(
      ['left-pad'],
    )
  })
})

describe("the Pi interactive module's own build", () => {
  const plugin = piInteractiveModulePlugin(PLAN, DIST)
  const resolveWith = (resolved: string | null) => (source: string, importer?: string) =>
    plugin.resolveId.handler.call(
      fromPartial<ThisParameterType<typeof plugin.resolveId.handler>>({
        resolve: () => Promise.resolve(resolved === null ? null : fromPartial({ id: resolved })),
      }),
      source,
      importer,
      fromPartial({}),
    )
  const load = (id: string) =>
    plugin.load.call(fromPartial<ThisParameterType<typeof plugin.load>>({}), id)

  it('bundles a module the plan gives it', async () => {
    const resolved = await resolveWith(`${DIST}/modes/index.js`)('./modes/index.js', 'entry')

    expect(resolved).toMatchObject({ id: `${DIST}/modes/index.js` })
  })

  it("resolves a module of Pi's the main bundle keeps to a stand-in that reads it from there", async () => {
    const standIn = '\0openwaggle-pi-interactive-peer:modes/interactive/theme/theme.js'
    const id = await resolveWith(`${DIST}/modes/interactive/theme/theme.js`)('./theme.js', 'x')

    expect(id).toBe(standIn)
    expect(load(standIn)).toMatchObject({
      code: expect.stringContaining(
        '.piInteractivePeer("@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js")',
      ),
    })
  })

  // Bundled as it is, such a module would run twice: here and in the main bundle.
  it("fails on a module of Pi's that is not under the dist the plan was read from", async () => {
    const other = '/other/node_modules/@earendil-works/pi-coding-agent/dist/config.js'
    const resolve = (source: string) =>
      plugin.resolveId.handler.call(
        fromPartial<ThisParameterType<typeof plugin.resolveId.handler>>({
          resolve: () => Promise.resolve(fromPartial({ id: other })),
          error: (message: unknown) => {
            throw new Error(String(message))
          },
        }),
        source,
        'x',
        fromPartial({}),
      )

    await expect(resolve('./config.js')).rejects.toThrow(
      `pi-interactive-module.js imports ${other}, a module of Pi's that is not under ${DIST}`,
    )
  })

  it('leaves a module from anywhere else to the build', async () => {
    const resolved = await resolveWith('/repo/node_modules/lovely-mermaid/index.js')('m', 'x')

    expect(resolved).toMatchObject({ id: '/repo/node_modules/lovely-mermaid/index.js' })
    expect(await resolveWith(null)('missing', 'x')).toBeNull()
    expect(load('/repo/node_modules/lovely-mermaid/index.js')).toBeNull()
  })

  it("re-exports the index's exports from the terminal UI's modules by their full paths", () => {
    expect(rootExportsSource(PLAN, DIST)).toBe(
      `export { main } from "${DIST}/main.js";\n` +
        `export { InteractiveMode, runPrintMode } from "${DIST}/modes/index.js";\n`,
    )
  })

  it('reads a shared module from the slot the main bundle fills', () => {
    expect(peerSource('chalk')).toMatch(
      /^module\.exports = require\(".*pi-interactive-module-peers\.ts"\)\.piInteractivePeer\("chalk"\);\n$/u,
    )
  })

  it('finds a module of the dist however its id is written', () => {
    expect(distFileOf(DIST, `${DIST}/core/sdk.js`)).toBe('core/sdk.js')
    expect(distFileOf('C:\\repo\\pi\\dist', 'C:/repo/pi/dist/core/sdk.js?v=1')).toBe('core/sdk.js')
    expect(distFileOf(DIST, '/repo/node_modules/pi/dist-other/core/sdk.js')).toBeNull()
    // A checkout whose own path holds what ends a path in a module id.
    expect(distFileOf('/work/c#/a?b/pi/dist', '/work/c#/a?b/pi/dist/index.js?v=1#x')).toBe(
      'index.js',
    )
  })
})
