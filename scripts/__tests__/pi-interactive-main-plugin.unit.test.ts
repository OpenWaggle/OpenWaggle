import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'
import { PI_INTERACTIVE_PLAN, piDistDirectory } from '../vite/pi-interactive-lazy-module'
import {
  mainBundleSource,
  piInteractiveMainPlugin,
  withoutRootExports,
  withPiCodingAgentModule,
} from '../vite/pi-interactive-main-plugin'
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

/** A plugin context whose `error` throws, as a build's does. */
const FAILING = {
  error: (message: unknown) => {
    throw new Error(String(message))
  },
}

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
      plugin.load.call(fromPartial<ThisParameterType<typeof plugin.load>>(FAILING), id)

    expect(() => load(`${DIST}/modes/index.js`)).toThrow(
      /imports Pi's modes\/index\.js, which pi-interactive-module\.js holds/u,
    )
    expect(load(`${DIST}/config.js`)).toBeNull()
    expect(load('/repo/src/modes/index.js')).toBeNull()
  })

  // A path the plugin cannot match (a link the resolver did not follow, another copy of Pi) would
  // leave the index its exports and both files every shared module.
  it("fails when the main bundle imports a module of Pi's from outside the dist the plan read", () => {
    const plugin = piInteractiveMainPlugin(PLAN, DIST)
    const other = '/repo/node_modules/@earendil-works/pi-coding-agent/dist/index.js'

    expect(() =>
      plugin.load.call(fromPartial<ThisParameterType<typeof plugin.load>>(FAILING), other),
    ).toThrow(`The main bundle imports ${other}, a module of Pi's that is not under ${DIST}`)
  })

  it("passes a module under the dist, and a dependency installed inside Pi's directory", () => {
    const pi = '/repo/node_modules/.bun/pi@1.0.0/node_modules/@earendil-works/pi-coding-agent'
    const plugin = piInteractiveMainPlugin(PLAN, `${pi}/dist`)
    const load = (id: string) =>
      plugin.load.call(fromPartial<ThisParameterType<typeof plugin.load>>(FAILING), id)

    expect(load(`${pi}/dist/config.js`)).toBeNull()
    expect(load(`${pi}/dist/config.js?v=1`)).toBeNull()
    expect(load(`${pi}/node_modules/chalk/source/index.js`)).toBeNull()
    expect(() => load(`${pi}/dist/main.js?v=1`)).toThrow(/imports Pi's main\.js, which/u)
    expect(() => load(`${pi}/package.json`)).toThrow(/a module of Pi's that is not under/u)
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

// Each of the three alone builds, and fails only where an extension reads a name: an index that
// lost the names with nothing that loads them, or a list of names the index still exports.
describe("the main build's changes to Pi, which belong together", () => {
  const INDEX_SOURCE = readFileSync(path.join(piDistDirectory(), 'index.js'), 'utf8')
  const VIRTUAL_MODULES_SOURCE = readFileSync(
    path.join(piDistDirectory(), 'core/extensions/virtual-modules.js'),
    'utf8',
  )

  function build() {
    const plugin = piInteractiveMainPlugin(PI_INTERACTIVE_PLAN, DIST)
    const transform = (code: string, id: string) =>
      plugin.transform.call(fromPartial<ThisParameterType<typeof plugin.transform>>({}), code, id)
    return {
      index: () => transform(INDEX_SOURCE, `${DIST}/index.js`),
      virtualModules: () =>
        transform(VIRTUAL_MODULES_SOURCE, `${DIST}/core/extensions/virtual-modules.js`),
      mainBundle: () =>
        plugin.load.call(
          fromPartial<ThisParameterType<typeof plugin.load>>(FAILING),
          '\0openwaggle-pi-interactive-main-bundle',
        ),
      end: (error?: Error) =>
        plugin.buildEnd.call(
          fromPartial<ThisParameterType<typeof plugin.buildEnd>>(FAILING),
          error,
        ),
    }
  }

  it('passes a build that made all three, and one that holds none of Pi', () => {
    const whole = build()
    whole.index()
    whole.virtualModules()
    whole.mainBundle()

    expect(() => whole.end()).not.toThrow()
    expect(() => build().end()).not.toThrow()
  })

  it.each([
    ['index.js', (steps: ReturnType<typeof build>) => [steps.virtualModules, steps.mainBundle]],
    [
      'core/extensions/virtual-modules.js',
      (steps: ReturnType<typeof build>) => [steps.index, steps.mainBundle],
    ],
    [
      'pi-interactive-main-bundle.ts',
      (steps: ReturnType<typeof build>) => [steps.index, steps.virtualModules],
    ],
  ])('fails a build that did not reach %s', (missing, made) => {
    const steps = build()
    for (const step of made(steps)) step()

    expect(() => steps.end()).toThrow(
      `The main build changed only part of Pi for pi-interactive-module.js: it did not reach ${missing}`,
    )
  })

  it('says nothing over the error of a build that already failed', () => {
    const steps = build()
    steps.index()

    expect(() => steps.end(new Error('the build failed'))).not.toThrow()
  })

  // A watch reads again only the modules that changed.
  it('passes a rebuild that reads none of them again', () => {
    const steps = build()
    steps.index()
    steps.virtualModules()
    steps.mainBundle()
    steps.end()

    expect(() => steps.end()).not.toThrow()
  })
})
