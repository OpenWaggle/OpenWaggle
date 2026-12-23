import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { peerMembersUsed, readsOf } from './server-cli-peer-reads.test-support'

describe('the peer members a server CLI source reads', () => {
  const FILE = 'src/main/x/fixture.ts'
  const EFFECT = "import * as Effect from 'effect/Effect'\n"
  const CREATE_REQUIRE = "import { createRequire } from 'node:module'\n"

  function read(source: string) {
    const { members, unsupported } = readsOf(FILE, source)
    const named = [...members].map(([peer, names]) => [peer, [...names].sort()] as const)
    return { members: Object.fromEntries(named), unsupported }
  }

  it.each([
    ['a namespace member', `${EFFECT}Effect.gen()`, ['gen']],
    ['a destructured member', `${EFFECT}const { gen, map: mapped } = Effect`, ['gen', 'map']],
    ['a member read by a literal key', `${EFFECT}Effect['gen']()`, ['gen']],
    ['a named import', "import { gen, type Effect as E } from 'effect/Effect'", ['gen']],
    ['a default import', "import Effect from 'effect/Effect'", ['default']],
    ['a named re-export', "export { gen } from 'effect/Effect'", ['gen']],
    [
      'a member, ignoring comments and strings',
      `${EFFECT}// Effect.never\nconst text = 'Effect.die'\nEffect.gen()`,
      ['gen'],
    ],
    [
      'a member, ignoring types',
      `${EFFECT}type T = Effect.Effect<number>\nconst f: typeof Effect.die = Effect.gen`,
      ['gen'],
    ],
    [
      'a re-export after a statement without a semicolon',
      "import './side-effect'\nconst from = 1\nexport { gen } from 'effect/Effect'",
      ['gen'],
    ],
    ['a member bound by an import alias', `${EFFECT}import gen = Effect.gen`, ['gen']],
    [
      'nothing for a type-only import-require alias',
      `${EFFECT}import type E = require('effect/Effect')`,
      [],
    ],
  ])('reads %s', (_name, source, members) => {
    expect(read(source)).toEqual({ members: { 'effect/Effect': members }, unsupported: [] })
  })

  const PEER_REQUIRE = 'a require the walker cannot read'
  it.each([
    ['a namespace passed on as a value', `${EFFECT}run(Effect)`, 'a peer namespace read whole'],
    [
      'a namespace held in another name',
      `${EFFECT}const E = Effect`,
      'a peer namespace read whole',
    ],
    ['a member read by a computed key', `${EFFECT}Effect[name]()`, 'a peer namespace read whole'],
    [
      'a rest element of a destructured namespace',
      `${EFFECT}const { gen, ...rest } = Effect`,
      'a peer namespace read whole',
    ],
    ['every member re-exported', "export * from 'effect/Effect'", 'a peer loaded whole'],
    ['a namespace re-exported', "export * as Effect from 'effect/Effect'", 'a peer loaded whole'],
    ['a dynamic import of a peer', "await import('effect/Effect')", 'a peer loaded whole'],
    ['a computed dynamic import', 'await import(specifier)', 'an import the walker cannot resolve'],
    ['a namespace exported on', `${EFFECT}export { Effect }`, 'a peer re-exported'],
    ['a peer loaded by require', "const Effect = require('effect/Effect')", PEER_REQUIRE],
    ['a source loaded by require', "const x = require('./x')", PEER_REQUIRE],
    [
      'a peer loaded by an import-require alias',
      "import Effect = require('effect/Effect')",
      'a peer loaded whole',
    ],
    [
      'a peer loaded by a created require',
      `${CREATE_REQUIRE}createRequire(import.meta.url)('effect/Effect')`,
      PEER_REQUIRE,
    ],
    [
      'a source loaded by a created require held in a name',
      `${CREATE_REQUIRE}const load = createRequire(import.meta.url)\nload('../x')`,
      PEER_REQUIRE,
    ],
    [
      'a require of a computed specifier',
      'const x = require(name)',
      'a require of a specifier the walker cannot read',
    ],
    ['a peer loaded by module.require', "module.require('effect/Effect')", PEER_REQUIRE],
    [
      'a peer loaded by an aliased createRequire',
      "import { createRequire as cr } from 'node:module'\ncr(import.meta.url)('effect/Effect')",
      PEER_REQUIRE,
    ],
    [
      'a peer loaded by createRequire from a node:module namespace',
      "import * as m from 'node:module'\nm.createRequire(import.meta.url)('effect/Effect')",
      PEER_REQUIRE,
    ],
    [
      'require held in another name',
      "const r = require\nr('effect/Effect')",
      'require used as a value',
    ],
    ['module.require passed on', 'run(module.require)', 'require used as a value'],
    [
      'createRequire held in another name',
      `${CREATE_REQUIRE}const c = createRequire`,
      'createRequire used as a value',
    ],
    [
      'a created require passed on without a name',
      `${CREATE_REQUIRE}run(createRequire(import.meta.url))`,
      'a createRequire result the walker cannot follow',
    ],
    [
      'a created require called in a function declared above it',
      `${CREATE_REQUIRE}function f() {\n  return load('effect/Effect')\n}\nconst load = createRequire(import.meta.url)`,
      PEER_REQUIRE,
    ],
    [
      'a workspace package the module would bundle',
      "import { a } from '@openwaggle/x'",
      'a package the module would bundle',
    ],
    [
      'a package the module would bundle',
      "import { a } from 'some-package'",
      'a package the module would bundle',
    ],
    [
      'a .js specifier',
      "import { a } from './a.js'",
      'a .js specifier the walker does not map to its source',
    ],
    ['an @/ path alias', "import { a } from '@/a'", 'a path alias the walker does not resolve'],
  ])('fails on %s, which it cannot read members from', (_name, source, message) => {
    expect(read(source).unsupported).toEqual([expect.stringContaining(`: ${message}`)])
  })

  it('fails on a directory import and a missing source, which it cannot walk', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'server-cli-peer-reads-'))
    try {
      await fs.mkdir(path.join(root, 'src/main/x/directory'), { recursive: true })
      await fs.writeFile(path.join(root, FILE), "import './directory'\nimport './missing'\n")
      await fs.writeFile(path.join(root, 'src/main/x/directory/index.ts'), '')

      expect((await peerMembersUsed(root, FILE)).unsupported.sort()).toEqual([
        `${FILE}: imports src/main/x/directory as a directory, which the walker does not resolve`,
        `${FILE}: imports src/main/x/missing.ts, which does not exist`,
      ])
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  it('follows the repository sources it loads at run time, not those it loads for types', () => {
    const source = [
      "import './side-effect'",
      "import { a } from '../a'",
      "import type { B } from './b'",
      "import { type C } from './c'",
      "export { d } from '@shared/d'",
      "export type { E } from './e'",
      "export * from './f'",
      "const g = () => import('./g')",
      "import { join } from 'node:path'",
    ].join('\n')

    expect(readsOf(FILE, source).follows).toEqual([
      'src/main/x/side-effect.ts',
      'src/main/a.ts',
      'src/shared/d.ts',
      'src/main/x/f.ts',
      'src/main/x/g.ts',
    ])
  })
})
