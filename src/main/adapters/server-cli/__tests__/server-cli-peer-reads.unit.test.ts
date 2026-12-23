import { describe, expect, it } from 'vitest'
import { readsOf } from './server-cli-peer-reads.test-support'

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

  it.each([
    ['a namespace passed on as a value', `${EFFECT}run(Effect)`],
    ['a namespace held in another name', `${EFFECT}const E = Effect`],
    ['a member read by a computed key', `${EFFECT}Effect[name]()`],
    ['a rest element of a destructured namespace', `${EFFECT}const { gen, ...rest } = Effect`],
    ['every member re-exported', "export * from 'effect/Effect'"],
    ['a namespace re-exported', "export * as Effect from 'effect/Effect'"],
    ['a dynamic import of a peer', "await import('effect/Effect')"],
    ['a computed dynamic import', 'await import(specifier)'],
    ['a namespace exported on', `${EFFECT}export { Effect }`],
    ['a peer loaded by require', "const Effect = require('effect/Effect')"],
    ['a source loaded by require', "const x = require('./x')"],
    ['a peer loaded by an import-require alias', "import Effect = require('effect/Effect')"],
    [
      'a peer loaded by a created require',
      `${CREATE_REQUIRE}createRequire(import.meta.url)('effect/Effect')`,
    ],
    [
      'a source loaded by a created require held in a name',
      `${CREATE_REQUIRE}const load = createRequire(import.meta.url)\nload('../x')`,
    ],
    ['a workspace package the module would bundle', "import { a } from '@openwaggle/x'"],
    ['a package the module would bundle', "import { a } from 'some-package'"],
  ])('fails on %s, which it cannot read members from', (_name, source) => {
    expect(read(source).unsupported).toHaveLength(1)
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
