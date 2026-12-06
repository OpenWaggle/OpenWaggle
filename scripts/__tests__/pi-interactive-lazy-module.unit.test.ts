import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'
import {
  PI_INTERACTIVE_MODULE_FILE_NAME,
  PI_INTERACTIVE_PEER_PACKAGES,
} from '../../src/main/adapters/pi/interactive/pi-interactive-module-file'
import { MAIN_LAZY_MODULES } from '../vite/main-lazy-modules'
import { NODE_BUILTIN_MODULES } from '../vite/node-builtins'
import {
  distFileOf,
  mainBundleSource,
  PI_INTERACTIVE_LAZY_MODULE,
  PI_INTERACTIVE_OWNED_PACKAGES,
  PI_INTERACTIVE_PLAN,
  peerSource,
  piDistDirectory,
  piInteractiveMainPlugin,
  piInteractiveModulePlugin,
  rootExportsSource,
  unplacedPackages,
  withoutRootExports,
  withPiCodingAgentModule,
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

describe("the main build's index of Pi", () => {
  const index = readFileSync(path.join(piDistDirectory(), 'index.js'), 'utf8')
  const trimmed = withoutRootExports(index)

  it("loses its re-exports of the terminal UI's modules and nothing else", () => {
    const exported = (source: string) =>
      parseSync('index.js', source, { sourceType: 'module' }).module.staticExports.flatMap(
        (statement) => statement.entries.flatMap((entry) => entry.exportName.name ?? []),
      )
    const lost = PI_INTERACTIVE_PLAN.rootExports.flatMap((root) => root.names)

    expect(exported(trimmed).toSorted()).toEqual(
      exported(index)
        .filter((name) => !lost.includes(name))
        .toSorted(),
    )
    expect(trimmed).not.toMatch(/["']\.\/(?:main|modes\/index)\.js["']/u)
  })

  // The transform returns no source map: it may not move any other character.
  it('keeps every other character where it was', () => {
    const before = index.split('\n')
    const after = trimmed.split('\n')
    const changed = after.filter((line, at) => line !== before[at])

    expect(after.map((line) => line.length)).toEqual(before.map((line) => line.length))
    expect(changed.length).toBeGreaterThan(0)
    expect(changed.filter((line) => line.trim() !== '')).toEqual([])
  })

  it("hands extensions OpenWaggle's pi-coding-agent module in place of that index", () => {
    const source = readFileSync(
      path.join(piDistDirectory(), 'core/extensions/virtual-modules.js'),
      'utf8',
    )
    const replaced = withPiCodingAgentModule(source)
    const module = path.resolve('src/main/adapters/pi/interactive/pi-coding-agent-module.ts')

    expect(replaced).toContain(
      `import { piCodingAgentModule as bundledPiCodingAgent } from ${JSON.stringify(module.replaceAll('\\', '/'))};`,
    )
    expect(replaced).not.toContain('"../../index.js"')
    expect(replaced.split('\n')).toHaveLength(source.split('\n').length)
    expect(replaced).toContain('"@earendil-works/pi-coding-agent": bundledPiCodingAgent,')
  })

  it.each([
    ['no longer imports the index', 'import * as pi from "../index.js";'],
    ['imports names of it', 'import { main } from "../../index.js";'],
    [
      'imports it twice',
      'import * as a from "../../index.js"; import * as b from "../../index.js";',
    ],
  ])("fails when Pi's list of extension modules %s", (_case, source) => {
    expect(() => withPiCodingAgentModule(source)).toThrow(/no longer imports its index/u)
  })

  it('fails when the main bundle imports a module the file holds', () => {
    const plugin = piInteractiveMainPlugin(PLAN, DIST)
    const load = (id: string) =>
      plugin.load.call(
        fromPartial<ThisParameterType<typeof plugin.load>>({
          error: (message: unknown) => {
            throw new Error(String(message))
          },
        }),
        id,
      )

    expect(() => load(`${DIST}/modes/index.js`)).toThrow(
      /imports Pi's modes\/index\.js, which pi-interactive-module\.js holds/u,
    )
    expect(load(`${DIST}/config.js`)).toBeNull()
    expect(load('/repo/src/modes/index.js')).toBeNull()
  })

  it('writes the module that hands the file what it shares and names what the index lost', () => {
    const source = mainBundleSource(PLAN, DIST)

    expect(source).toContain(
      `"@earendil-works/pi-coding-agent/dist/config.js": () => require("${DIST}/config.js"),`,
    )
    expect(source).toContain(
      '"@earendil-works/pi-tui": () => require("openwaggle-pi-import:@earendil-works/pi-tui"),',
    )
    expect(source).toContain(
      'export const PI_INTERACTIVE_EXPORTS = ["main","InteractiveMode","runPrintMode"];',
    )
    // Each is required when the file asks, never as this module loads.
    expect(source).not.toMatch(/^import /mu)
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
  })
})
