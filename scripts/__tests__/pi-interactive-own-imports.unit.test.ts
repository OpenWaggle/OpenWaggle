import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { packageMembersRead } from '../package-members-read'
import { PI_INTERACTIVE_PLAN } from '../vite/pi-interactive-lazy-module'

const PI_CODING_AGENT = '@earendil-works/pi-coding-agent'
const PI_CODING_AGENT_MODULE = 'src/main/adapters/pi/interactive/pi-coding-agent-module.ts'
const SOURCE_FILE = /\.(?:ts|tsx|mts)$/u
const NOT_BUNDLED = /(?:^|\/)__tests__\/|\.test\.|\.test-harness\.|(?:^|\/)test-support\/|\.d\.ts$/u

/** The directories the main build bundles OpenWaggle's own source from. */
function mainSourceRoots() {
  const packages = readdirSync('packages', { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/${entry.name}/src`)
  return ['src/main', 'src/shared', ...packages]
}

/** Every module of OpenWaggle's own that names Pi's package and is no test. */
function modulesNamingPi() {
  return mainSourceRoots()
    .flatMap((root) =>
      readdirSync(root, { recursive: true, encoding: 'utf8' }).map(
        (file) => `${root}/${file.split(path.sep).join('/')}`,
      ),
    )
    .filter((file) => SOURCE_FILE.test(file) && !NOT_BUNDLED.test(file))
    .map((file) => ({ file, source: readFileSync(file, 'utf8') }))
    .filter((module) => module.source.includes(PI_CODING_AGENT))
}

// The main build removes the terminal UI's names from Pi's index (pi-interactive-main-plugin.ts).
// A named import of one then fails the build. A member read of a namespace import, or of what
// `import()` resolves to, builds, and is undefined in the built app alone.
describe("what OpenWaggle's own source uses of Pi's index", () => {
  const uses = packageMembersRead(modulesNamingPi(), PI_CODING_AGENT)
  const lost = PI_INTERACTIVE_PLAN.rootExports.flatMap((root) => root.names)

  it('reads none of the names the main build removes from it', () => {
    expect(uses.names).toContain('createAgentSessionRuntime')
    expect(uses.names.filter((name) => lost.includes(name))).toEqual([])
  })

  // Read one of those names through `piCodingAgentModule`, which loads the file that holds it.
  it('takes the index as a whole only in the module that adds those names back', () => {
    expect(uses.unlisted).toEqual([
      `${PI_CODING_AGENT_MODULE}: the ${PI_CODING_AGENT} namespace used other than by reading a named member`,
    ])
  })

  it.each([
    ['a member read of a namespace import', `import * as pi from '${PI_CODING_AGENT}'; pi.main()`],
    ['a named import', `import { main } from '${PI_CODING_AGENT}'; main()`],
    ['a re-export', `export { main } from '${PI_CODING_AGENT}'`],
  ])('sees %s of a removed name', (_case, source) => {
    const { names } = packageMembersRead([{ file: 'own.ts', source }], PI_CODING_AGENT)

    expect(names.filter((name) => lost.includes(name))).toEqual(['main'])
  })

  it.each([
    ['an import()', `const pi = await import('${PI_CODING_AGENT}'); pi.main()`],
    ['a re-export of all', `export * from '${PI_CODING_AGENT}'`],
    ['a namespace passed on', `import * as pi from '${PI_CODING_AGENT}'; register(pi)`],
  ])('lists %s, whose reads it cannot follow', (_case, source) => {
    const { unlisted } = packageMembersRead([{ file: 'own.ts', source }], PI_CODING_AGENT)

    expect(unlisted).toHaveLength(1)
  })

  // A type is erased by the build: `InteractiveMode` as a type costs nothing and breaks nothing.
  it('reads an import of a type as no use', () => {
    const source =
      `import type { InteractiveMode } from '${PI_CODING_AGENT}'\n` +
      `import { type CustomEditor, createAgentSession } from '${PI_CODING_AGENT}'\n` +
      `export type { main } from '${PI_CODING_AGENT}'\n` +
      'export const session: InteractiveMode | CustomEditor | typeof createAgentSession = createAgentSession\n'

    expect(packageMembersRead([{ file: 'own.ts', source }], PI_CODING_AGENT)).toEqual({
      names: ['createAgentSession'],
      unlisted: [],
    })
  })
})
