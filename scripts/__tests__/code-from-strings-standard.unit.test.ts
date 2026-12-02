import { describe, expect, it } from 'vitest'
import { collectCodeFromStringsViolations } from '../standards/code-from-strings'

// Built at runtime so this file's own text does not hold what the rule looks for.
const EVAL_OPTION = ['eval', 'true'].join(': ')
const ARGV_URL = ['pathToFileURL', '(process.argv[1])'].join('')

function kindsOf(source: string, file = 'src/main/utils/worker.ts') {
  return collectCodeFromStringsViolations(file, source).map(
    (violation) => /^\[([a-z-]+)\]/u.exec(violation.message)?.[1],
  )
}

describe('no code run from strings', () => {
  it.each([
    `new Worker(SOURCE, { ${EVAL_OPTION}, workerData })`,
    `new Worker(\`const x = 1\`, {\n  ${EVAL_OPTION},\n})`,
    "new Worker('data:text/javascript,postMessage(1)')",
    'new Worker(new URL("data:text/javascript,1"))',
    'new threads.Worker(`data:text/javascript,1`)',
    'new Worker(SOURCE, { eval: !0 })',
    'new Worker(SOURCE, { eval: fromString })',
    "new Worker(SOURCE, { 'eval': true })",
    'new Worker(`data:text/javascript,${code}`)',
    'new Worker(`data:${type},${code}`)',
    'const script = `data:text/javascript,${code}`',
    `new Worker(SOURCE, { ${EVAL_OPTION} } satisfies WorkerOptions)`,
    `new Worker(SOURCE, { ${EVAL_OPTION} } as WorkerOptions)`,
    `new Worker(SOURCE, { ${EVAL_OPTION} as boolean })`,
    `const options: WorkerOptions = { ${EVAL_OPTION} }\nnew Worker(SOURCE, options)`,
    'new (Worker)(`data:text/javascript,${code}`)',
    "new Worker('data:' + type + ',' + code)",
    "new Worker(SOURCE, { ['eval']: true })",
    "new Worker(new URL(('data:text/javascript,1') as string))",
    // A data: URL kept in a variable is followed to the Worker it starts.
    "const module = new URL('data:text/javascript,postMessage(1)')\nnew Worker(module)",
    // A glob string's `/*` once read as a comment opener, hiding the code up to the next `*/`.
    `const GLOB = 'src/**'\nnew Worker(SOURCE, { ${EVAL_OPTION} })\n/** doc */\nexport {}`,
  ])('rejects a worker started from source text: %s', (source) => {
    expect(collectCodeFromStringsViolations('src/main/utils/worker.ts', source)).toEqual([
      expect.objectContaining({ message: expect.stringContaining('typed worker entry') }),
    ])
  })

  it.each([
    'new Worker(file, { eval: false })',
    "const icon = new URL('data:image/png;base64,AAAA')",
    'interface Options { readonly eval: boolean }',
    'const { eval: evaluate } = options',
    'const helpers = { eval() { return 1 } }',
    'const table = { [eval]: 1 }',
    "const note = 'pass eval: true to run a string'",
    // A JavaScript data: URL that only a test hands to a validator is data, not a sink.
    "expect(isAllowedFrameUrl('data:text/javascript,globalThis.pwned=1')).toBe(false)",
    "const blocked = new URL('data:text/javascript,1')",
  ])('accepts eval set to false, and a data: URL that starts no worker: %s', (source) => {
    expect(kindsOf(source, 'src/renderer/src/icon.ts')).not.toContain('worker-source-text')
  })

  it('accepts a worker started by path and the rule text in comments, but checks tests too', () => {
    expect(
      collectCodeFromStringsViolations(
        'src/main/utils/worker.ts',
        `// Never ${EVAL_OPTION}.\nnew Worker(path.join(__dirname, FILE), { workerData })`,
      ),
    ).toEqual([])
    expect(
      kindsOf(`new Worker(SOURCE, { ${EVAL_OPTION} })`, 'src/main/utils/__tests__/w.unit.test.ts'),
    ).toEqual(['worker-source-text'])
  })

  it.each([
    `if (process.argv[1] !== undefined && import.meta.url === ${ARGV_URL}.href) {`,
    'const entryPath = process.argv[1]\nif (entryPath && import.meta.url === pathToFileURL(entryPath).href) {',
    "if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {",
    'if (process.argv[1] === currentModulePath) {',
    'if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {',
    "if (process.argv?.[1]?.endsWith('check.ts')) {",
    'if (process.argv.at(1) === here) {',
    'if (process.argv?.at(1) === here) {',
    'const [, script] = process.argv',
    'const { 1: script } = process.argv',
    'if (process.argv.at?.(1) === here) {',
    'const script = (process.argv as string[])[1]',
    `const GLOB = 'scripts/**'\nif (process.argv[1] === here) main()\n/** doc */\nexport {}`,
    // Through slice, Bun, computed access and the file's own aliases.
    'const [script] = process.argv.slice(1)',
    'if (Bun.argv[1] === here) main()',
    "if (process['argv'][1] === here) main()",
    'const argv = process.argv\nif (argv[1] === here) main()',
    'const args = process.argv\nconst all = args\nif (all.at(1) === here) main()',
    'const { argv } = process\nconst [, script] = argv',
    'const { argv: list } = Bun\nif (list[1] === here) main()',
    "import { argv } from 'node:process'\nif (argv[1] === here) main()",
  ])('rejects a hand-written invocation check a symlink defeats: %s', (guard) => {
    expect(collectCodeFromStringsViolations('scripts/qa/smoke.ts', guard)).toEqual([
      expect.objectContaining({ message: expect.stringContaining('isInvokedDirectly') }),
    ])
  })

  it('lets a script read its other arguments', () => {
    for (const source of [
      'const [, command] = process.argv.slice(2)',
      'const [first] = process.argv.slice(2)',
      'const args = process.argv.slice(2)',
      'const node = process.argv[0]',
      'const argv = process.argv.slice(2)\nconst [first] = argv\nconst next = argv[1]',
      'const { argv } = parseArgs(options)\nconst x = argv[1]',
      "const rows = table['argv']\nconst y = rows[1]",
    ]) {
      expect(collectCodeFromStringsViolations('scripts/tool.ts', source), source).toEqual([])
    }
  })

  it('lets the helper, the Pi bundle smoke entry, tests and app code read the script path', () => {
    const read = 'const script = process.argv[1]'
    for (const file of [
      'scripts/support/direct-invocation.ts',
      'scripts/support/pi-main-bundle-smoke-entry.ts',
      'scripts/support/__tests__/direct-invocation.unit.test.ts',
      'src/main/agents/reader.ts',
    ]) {
      expect(collectCodeFromStringsViolations(file, read), file).toEqual([])
    }
  })

  it('falls back to the text match for a file that does not parse', () => {
    const broken = `const half = (\nnew Worker(SOURCE, { ${EVAL_OPTION} })`

    expect(kindsOf(broken, 'src/main/broken.ts')).toEqual(['worker-source-text'])
    expect(kindsOf('const a = (\nprocess.argv.at?.(1)', 'scripts/broken.ts')).toEqual([
      'script-path-argument',
    ])
    expect(kindsOf('const a = (\neval(code)', 'src/main/broken.ts')).toEqual(['eval-call'])
  })

  it('reports each site with its line, once per line and kind', () => {
    const violations = collectCodeFromStringsViolations(
      'src/main/run.ts',
      "const a = 1\n\neval(a); eval(a)\nconst b = new Function('return 1')",
    )

    expect(violations.map((violation) => violation.detail)).toEqual([
      'src/main/run.ts:3',
      'src/main/run.ts:4',
    ])
  })

  it.each([
    ['src/main/run.ts', true],
    ['scripts/__tests__/x.unit.test.ts', true],
    ['tests/fixtures/x.ts', true],
    ['packages/pi-x/src/run.mts', true],
    ['.pi/extensions/guard.ts', true],
    ['website/src/demo.ts', true],
    ['functions/_lib/route.cts', true],
    ['fixtures/extensions/x/src/a.js', true],
    // The input is the repository's file list, which never holds an installed node_modules: a
    // tracked file under a folder of that name is ours.
    ['node_modules/x/index.ts', true],
    ['packages/x/node_modules/y/index.ts', true],
    ['src/my_node_modules/index.ts', true],
    // A declaration file holds no code that runs.
    ['src/types/globals.d.ts', false],
    ['packages/x/src/index.d.mts', false],
    ['scripts/notes.md', false],
  ])('checks every TypeScript code file, tests included: %s', (file, checked) => {
    expect(kindsOf('eval(code)', file)).toEqual(checked ? ['eval-call'] : [])
  })

  it('reads an Astro component frontmatter and its scripts, not its JSON-LD', () => {
    const component = [
      '---',
      'const title = "Docs"',
      'eval(title)',
      '---',
      '<h1>{title}</h1>',
      '<script>',
      "  setTimeout('tick()', 10)",
      '</script>',
      '<script type="application/ld+json">{"eval(": 1}</script>',
    ].join('\n')

    expect(
      collectCodeFromStringsViolations('website/src/components/Docs.astro', component).map(
        (violation) => violation.detail,
      ),
    ).toEqual(['website/src/components/Docs.astro:3', 'website/src/components/Docs.astro:7'])
  })
})
