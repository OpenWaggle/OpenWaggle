import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { parseArguments, selectUnitTests } from '../affected-unit-tests'

const INSTALLER_TEST = 'scripts/__tests__/quick-installer-download-retry.unit.test.ts'
const WORKFLOWS_TEST = 'scripts/__tests__/workflow-node-script-imports.unit.test.ts'
const SCREENSHOTS_TEST = 'scripts/__tests__/website-screenshot-manifest.unit.test.ts'
const SECURITY_TEST = 'src/main/security/__tests__/web-security-policy.unit.test.ts'
const BUNDLE_TEST = 'scripts/__tests__/main-bundle-graph.unit.test.ts'

const UNIT_TESTS = new Map([
  [INSTALLER_TEST, "const source = await fs.readFile('scripts/install.sh', 'utf8')"],
  [WORKFLOWS_TEST, "const WORKFLOW_DIRECTORIES = ['.github/workflows', '.github/actions']"],
  [SCREENSHOTS_TEST, "readdirSync(path.join(ROOT, 'website/public/screenshots/'))"],
  [SECURITY_TEST, "const RENDERER_INDEX = 'src/renderer/index.html'"],
  [BUNDLE_TEST, "const ENTRY = 'src/main/index.ts'"],
  // Names `install.sh` only by its basename, as an installer URL.
  ['website/src/lib/__tests__/installer-url.unit.test.ts', "expect(url).toMatch('/install.sh')"],
  // Holds `website/public` only inside a longer path, and `scripts` only as one segment.
  ['scripts/__tests__/other.unit.test.ts', "join('website/public/robots.txt', 'scripts')"],
  ['src/main/__tests__/a.unit.test.ts', "import { a } from '../a'"],
])

function readUnitTests() {
  return vi.fn(async () => UNIT_TESTS)
}

async function namedBy(changed: readonly string[]) {
  const selection = await selectUnitTests(changed, readUnitTests())
  return selection.kind === 'related'
    ? selection.files.filter((file) => !changed.includes(file))
    : []
}

describe('the unit tests a push runs', () => {
  it('runs the whole tier when there is no merge base, never nothing', async () => {
    expect(await selectUnitTests(undefined, readUnitTests())).toEqual({
      kind: 'whole-tier',
      reason: 'no merge base to compare with',
    })
  })

  it('runs nothing, and reads no test, when nothing changed', async () => {
    const read = readUnitTests()
    expect(await selectUnitTests([], read)).toEqual({ kind: 'none' })
    expect(read).not.toHaveBeenCalled()
  })

  it.each(['bun.lock', 'bunfig.toml', 'patches/node-pty@1.1.0.patch'])(
    'runs the whole tier for %s, which the module graph cannot follow',
    async (file) => {
      const read = readUnitTests()
      expect(await selectUnitTests(['scripts/install.sh', file], read)).toEqual({
        kind: 'whole-tier',
        reason: `${file} changed`,
      })
      expect(read).not.toHaveBeenCalled()
    },
  )

  it('gives every changed file to the module graph and reads the tests once', async () => {
    const changed = ['src/main/a.ts', 'packages/waggle-core/src/c.ts', 'docs/x.md']
    const read = readUnitTests()
    expect(await selectUnitTests(changed, read)).toEqual({ kind: 'related', files: changed })
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('adds the test that names a changed shell script by its full path, and no other', async () => {
    expect(await namedBy(['scripts/install.sh'])).toEqual([INSTALLER_TEST])
  })

  it.each([
    ['TypeScript', 'src/main/index.ts', BUNDLE_TEST],
    ['HTML', 'src/renderer/index.html', SECURITY_TEST],
  ])('adds the test that names changed %s under src by its path', async (_kind, file, test) => {
    expect(await namedBy([file])).toEqual([test])
  })

  it.each([
    ['a workflow', '.github/workflows/release.yml', WORKFLOWS_TEST],
    ['a deleted action', '.github/actions/gone/action.yml', WORKFLOWS_TEST],
    ['a screenshot', 'website/public/screenshots/agents-page.png', SCREENSHOTS_TEST],
  ])('adds the test that names the directory of %s as a literal', async (_name, file, test) => {
    expect(await namedBy([file])).toEqual([test])
  })

  it.each([
    ['a doc', '.agents/memory/release-and-ci.md'],
    ['a file under a directory named only inside a longer path', 'website/public/x.svg'],
    ['a file under a one-segment directory', 'scripts/release.ts'],
  ])('adds no test for %s', async (_name, file) => {
    expect(await namedBy([file])).toEqual([])
  })

  it('runs the union of the graph and the tests that name each changed file', async () => {
    const changed = ['src/main/a.ts', '.github/workflows/ci.yml', 'scripts/install.sh']
    expect(await selectUnitTests(changed, readUnitTests())).toEqual({
      kind: 'related',
      files: [...changed, INSTALLER_TEST, WORKFLOWS_TEST],
    })
  })

  it('lists a changed test that names a changed file once', async () => {
    const changed = ['scripts/install.sh', INSTALLER_TEST]
    expect(await selectUnitTests(changed, readUnitTests())).toEqual({
      kind: 'related',
      files: changed,
    })
  })
})

describe('the selector command line', () => {
  const root = path.resolve('/repository')

  it('compares with origin/main and runs the tests by default', () => {
    expect(parseArguments([], root)).toEqual({ base: 'origin/main', list: false, files: [] })
  })

  it('lists the selection for the files it is given against another base', () => {
    expect(parseArguments(['--base', 'main', '--list', 'scripts/install.sh'], root)).toEqual({
      base: 'main',
      list: true,
      files: ['scripts/install.sh'],
    })
  })

  it('takes files as repository paths, whether typed relative or absolute', () => {
    expect(
      parseArguments(['./scripts/../scripts/install.sh', path.join(root, 'docs', 'x.md')], root)
        .files,
    ).toEqual(['scripts/install.sh', 'docs/x.md'])
  })

  it.each([
    [['--changed'], 'unknown option --changed'],
    [['--base'], '--base needs a ref'],
    [['--base', '--list'], '--base needs a ref'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseArguments(argv, root)).toThrow(message)
  })
})

describe('a test that names a changed file by its full path', () => {
  async function names(file: string, source: string) {
    const test = 'scripts/__tests__/subject.unit.test.ts'
    const selection = await selectUnitTests([file], async () => new Map([[test, source]]))
    return selection.kind === 'related' && selection.files.includes(test)
  }

  it.each([
    ['scripts/install.sh', "readFile('./scripts/install.sh')"],
    ['src/renderer/index.html', "new URL('../../src/renderer/index.html', import.meta.url)"],
    ['.github/workflows/release.yml', 'readFile(`${ROOT}/.github/workflows/release.yml`)'],
    ['scripts/install.sh', "'https://raw.githubusercontent.com/o/r/main/scripts/install.sh'"],
    ['scripts/release.sh', 'const SCRIPT = "tools/scripts/release.sh"'],
    ['README.md', 'expect(read(`README.md`)).toContain(url)'],
    ['README.md', "readFile('./README.md')"],
    ['README.md', 'readFile(`${root}/README.md`)'],
    ['README.md', "readFile(ROOT + '/README.md')"],
    ['README.md', "readFile(join(__dirname, '../../README.md'))"],
    ['scripts/install.sh', "fetch('/scripts/install.sh?ref=main')"],
    ['README.md', "link('/README.md#install')"],
    ['README.md', 'read(join(ROOT, `README.md`))'],
    ['scripts/install.sh', "const PATHS = { install: 'scripts/install.sh:12' }"],
    ['scripts/install.sh', "['scripts/install.sh', 'scripts/uninstall.sh']"],
    ['scripts/install.sh', '// Reads scripts/install.sh, the installer.'],
    ['scripts/install.sh', '// Reads scripts/install.sh. Then it checks the URL.'],
    ['README.md', "readFile('README.md')"],
    ['README.md', 'const README = `README.md`'],
    ['scripts/install.sh', '// reads scripts/install.sh\nconst x = 1'],
    ['scripts/install.sh', '// reads scripts/install.sh'],
    ['scripts/install.sh', 'reads scripts/install.sh.'],
  ])('selects %s named as %s', async (file, source) => {
    expect(await names(file, source)).toBe(true)
  })

  it.each([
    ['README.md', "readFile('fixtures/x/README.md')"],
    ['README.md', "readFile('README.mdx')"],
    ['scripts/install.sh', "readFile('scripts/install.sh.bak')"],
    ['scripts/install.sh', "readFile('scripts/install.sh-old')"],
  ])('does not select %s for %s', async (file, source) => {
    expect(await names(file, source)).toBe(false)
  })
})
