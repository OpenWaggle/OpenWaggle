import { describe, expect, it, vi } from 'vitest'
import { parseArguments, selectUnitTests } from '../affected-unit-tests'

const UNIT_TESTS = new Map([
  [
    'scripts/__tests__/quick-installer-download-retry.unit.test.ts',
    "const source = await fs.readFile('scripts/install.sh', 'utf8')",
  ],
  [
    'scripts/__tests__/ci-workflow.unit.test.ts',
    "const workflow = readFileSync('.github/workflows/ci.yml', 'utf8')",
  ],
  // Names `install.sh` only by its basename, as an installer URL.
  ['website/src/lib/__tests__/installer-url.unit.test.ts', "expect(url).toMatch('/install.sh')"],
  ['src/main/__tests__/a.unit.test.ts', "import { a } from '../a'"],
])

function readUnitTests() {
  return vi.fn(async () => UNIT_TESTS)
}

describe('the unit tests a push runs', () => {
  it('runs the whole tier when there is no merge base, never nothing', async () => {
    expect(await selectUnitTests(undefined, readUnitTests())).toEqual({
      kind: 'whole-tier',
      reason: 'no merge base to compare with',
    })
  })

  it('runs nothing when nothing changed', async () => {
    expect(await selectUnitTests([], readUnitTests())).toEqual({ kind: 'none' })
  })

  it.each(['bun.lock', 'bunfig.toml', 'patches/node-pty@1.1.0.patch'])(
    'runs the whole tier for %s, which the module graph cannot follow',
    async (file) => {
      expect(await selectUnitTests(['scripts/install.sh', file], readUnitTests())).toEqual({
        kind: 'whole-tier',
        reason: `${file} changed`,
      })
    },
  )

  it.each([
    ['TypeScript under src', ['src/main/a.ts', 'src/renderer/src/b.tsx']],
    ['TypeScript under packages', ['packages/waggle-core/src/c.ts']],
  ])('leaves %s to the module graph, without reading a test', async (_name, changed) => {
    const read = readUnitTests()
    expect(await selectUnitTests(changed, read)).toEqual({ kind: 'related', files: changed })
    expect(read).not.toHaveBeenCalled()
  })

  it('adds the test that names a changed shell script by its path, and no other', async () => {
    expect(await selectUnitTests(['scripts/install.sh'], readUnitTests())).toEqual({
      kind: 'related',
      files: [
        'scripts/install.sh',
        'scripts/__tests__/quick-installer-download-retry.unit.test.ts',
      ],
    })
  })

  it.each([
    ['a doc', '.agents/memory/release-and-ci.md'],
    ['a deleted action', '.github/actions/gone/action.yml'],
    ['JSON under src', 'src/shared/data.json'],
  ])('adds no test for %s no test names', async (_name, file) => {
    expect(await selectUnitTests([file], readUnitTests())).toEqual({
      kind: 'related',
      files: [file],
    })
  })

  it('runs the union of the graph and the tests that name each changed file', async () => {
    const changed = ['src/main/a.ts', '.github/workflows/ci.yml', 'scripts/install.sh']
    expect(await selectUnitTests(changed, readUnitTests())).toEqual({
      kind: 'related',
      files: [
        ...changed,
        'scripts/__tests__/quick-installer-download-retry.unit.test.ts',
        'scripts/__tests__/ci-workflow.unit.test.ts',
      ],
    })
  })

  it('lists a changed test that names a changed file once', async () => {
    const changed = [
      'scripts/install.sh',
      'scripts/__tests__/quick-installer-download-retry.unit.test.ts',
    ]
    expect(await selectUnitTests(changed, readUnitTests())).toEqual({
      kind: 'related',
      files: changed,
    })
  })
})

describe('the selector command line', () => {
  it('compares with origin/main and runs the tests by default', () => {
    expect(parseArguments([])).toEqual({ base: 'origin/main', list: false, files: [] })
  })

  it('lists the selection for the files it is given against another base', () => {
    expect(parseArguments(['--base', 'main', '--list', 'scripts/install.sh'])).toEqual({
      base: 'main',
      list: true,
      files: ['scripts/install.sh'],
    })
  })
})
