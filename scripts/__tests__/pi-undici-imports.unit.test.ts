import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PI_UNDICI_IMPORTS } from '../../src/main/adapters/pi/undici/pi-undici-imports'
import { packageMembersRead } from '../package-members-read'
import { lockedDependents } from '../provider-sdk-imports'

const PI_PREBUILT_BUNDLE = `bundle${path.sep}`

/**
 * Every module of pi-coding-agent the app's build can bundle: all of `dist` but `dist/bundle`, Pi's
 * prebuilt CLI, which only its `bin` and `./rpc-entry` export reach and no app source imports.
 */
function piCodingAgentModules() {
  const dist = path.join(realpathSync('node_modules/@earendil-works/pi-coding-agent'), 'dist')
  return readdirSync(dist, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.js') && !file.startsWith(PI_PREBUILT_BUNDLE))
    .map((file) => ({ file, source: readFileSync(path.join(dist, file), 'utf8') }))
}

describe('what built modules use of a package', () => {
  it.each([
    ['named and default imports', 'import u, { Agent } from "undici";', ['Agent', 'default'], []],
    [
      'the members read of a namespace import',
      'import * as u from "undici"; new u.Client(o); u.install?.(); u.setGlobalDispatcher(d);',
      ['Client', 'install', 'setGlobalDispatcher'],
      [],
    ],
    [
      'no member for a property or key named like the namespace',
      'import * as u from "undici"; o.u = { u: 1 }; class C { u() {} } new u.Pool(o);',
      ['Pool'],
      [],
    ],
    [
      'a namespace passed on',
      'import * as u from "undici"; use(u);',
      [],
      ['http.js: the undici namespace used other than by reading a named member'],
    ],
    [
      'a namespace in a shorthand property',
      'import * as u from "undici"; const peers = { u };',
      [],
      ['http.js: the undici namespace used other than by reading a named member'],
    ],
    [
      'a computed read of the namespace',
      'import * as u from "undici"; u[name];',
      [],
      ['http.js: the undici namespace used other than by reading a named member'],
    ],
    ['a re-export', 'export { Agent } from "undici";', ['Agent'], []],
    ['a re-export of all', 'export * from "undici";', [], ['http.js: export * from undici']],
    ['a dynamic import', 'const u = import("undici");', [], ['http.js: import() of undici']],
    [
      'a subpath',
      'import { Agent } from "undici/lib/agent.js";',
      [],
      ['http.js: import of undici/lib/agent.js'],
    ],
    [
      'an import for its side effects',
      'import "undici";',
      [],
      ['http.js: import of undici for its side effects'],
    ],
    ['a require', 'const { Agent } = require("undici");', [], ['http.js: a call passed "undici"']],
    [
      'a require made from the module',
      'import { createRequire } from "node:module"; createRequire(import.meta.url)("undici/lib/agent.js");',
      [],
      ['http.js: a call passed "undici/lib/agent.js"'],
    ],
    [
      'another package',
      'import * as u from "undici-types"; use(u); require("undici-types");',
      [],
      [],
    ],
  ])('lists %s', (_kind, source, names, unlisted) => {
    expect(packageMembersRead([{ file: 'http.js', source }], 'undici')).toEqual({ names, unlisted })
  })

  // The Workspace handoff module is handed `Schema` member by member (workspace-handoff-module.ts).
  it.each([
    [
      'the members read of a namespace exported by name, and none of its uses in types',
      'import { Schema, parse } from "@shared/schema"; type T = Schema.Top; const s: typeof Schema = x; Schema.Struct({ a: Schema.String }); parse(s)',
      ['Schema.String', 'Schema.Struct', 'parse'],
      [],
    ],
    [
      'a namespace exported by name and passed on',
      'import { Schema } from "@shared/schema"; use(Schema);',
      [],
      ['marker.ts: Schema of @shared/schema used other than by reading a member'],
    ],
  ])('lists %s', (_kind, source, names, unlisted) => {
    expect(
      packageMembersRead([{ file: 'marker.ts', source }], '@shared/schema', ['Schema']),
    ).toEqual({ names, unlisted })
  })
})

// A Pi upgrade that uses one more member of undici must fail here, not in a Run: the stand-in the
// main bundle resolves Pi's `undici` import to exports only these, and Rolldown leaves a member a
// namespace import reads but the stand-in lacks undefined instead of failing the build.
describe("Pi's use of undici", () => {
  it('is, in every module the app can bundle, exactly the names its stand-in exports', () => {
    expect(packageMembersRead(piCodingAgentModules(), 'undici')).toEqual({
      names: Object.keys(PI_UNDICI_IMPORTS).toSorted(),
      unlisted: [],
    })
  })

  // The test above reads pi-coding-agent's modules only. Bun installs a package with the
  // dependencies it declares and no others, so only these can import undici. Another one here needs
  // a look: its modules in the main bundle would get the stand-in too.
  it('is the only use the stand-in serves of the packages that depend on undici', () => {
    expect(lockedDependents(readFileSync('bun.lock', 'utf8'), 'undici')).toEqual([
      '@earendil-works/pi-coding-agent',
      // The main bundle holds its NodeServices modules only. Its `Undici.js` default-imports undici,
      // which the stand-in does not export, so bundling it fails the main build (MISSING_EXPORT).
      '@effect/platform-node',
      // Build, test and website tooling: never in a main build.
      '@electron/get',
      '@modelcontextprotocol/conformance',
      // Bundled into web-access-module.js, whose import of undici reads the undici the main bundle
      // hands it, the emitted file's own (src/main/adapters/pi/web-access/web-access-module.ts).
      '@openwaggle/web-access',
      'jsdom',
      'node-gyp',
      // An optional peer, imported only by its X.509 transport modules, which no Pi API reaches and
      // openai-module.js does not hold.
      'openai',
      // The app: through src/main/adapters/undici/undici.ts, which the main build serves from the
      // emitted file, and in build scripts.
      'openwaggle',
      'unifont',
    ])
  })
})
