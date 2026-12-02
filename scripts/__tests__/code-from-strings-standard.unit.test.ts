import { describe, expect, it } from 'vitest'
import { collectCodeFromStringsViolations } from '../standards/code-from-strings'

// Built at runtime so this file's own text does not hold what the rule looks for.
const EVAL_OPTION = ['eval', 'true'].join(': ')
const ARGV_URL = ['pathToFileURL', '(process.argv[1])'].join('')

describe('no code run from strings', () => {
  it('rejects a worker started from source text', () => {
    for (const source of [
      `new Worker(SOURCE, { ${EVAL_OPTION}, workerData })`,
      `new Worker(\`const x = 1\`, {\n  ${EVAL_OPTION},\n})`,
      "new Worker('data:text/javascript,postMessage(1)')",
      'new Worker(new URL("data:text/javascript,1"))',
      'new threads.Worker(`data:text/javascript,1`)',
      'new Worker(SOURCE, { eval: !0 })',
      'new Worker(SOURCE, { eval: fromString })',
      "new Worker(SOURCE, { 'eval': true })",
      "const module = new URL('data:text/javascript,postMessage(1)')",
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
      // A glob string's `/*` once read as a comment opener, hiding the code up to the next `*/`.
      `const GLOB = 'src/**'\nnew Worker(SOURCE, { ${EVAL_OPTION} })\n/** doc */\nexport {}`,
    ]) {
      expect(collectCodeFromStringsViolations('src/main/utils/worker.ts', source), source).toEqual([
        expect.objectContaining({ message: expect.stringContaining('typed worker entry') }),
      ])
    }
  })

  it('accepts eval set to false, and a data: URL that starts no worker', () => {
    for (const source of [
      'new Worker(file, { eval: false })',
      "const icon = new URL('data:image/png;base64,AAAA')",
      'interface Options { readonly eval: boolean }',
      'const { eval: evaluate } = options',
      'const helpers = { eval() { return 1 } }',
      'const table = { [eval]: 1 }',
      "const note = 'pass eval: true to run a string'",
    ]) {
      expect(collectCodeFromStringsViolations('src/renderer/src/icon.ts', source), source).toEqual(
        [],
      )
    }
  })

  it('accepts a worker started by path, and the rule text in comments or tests', () => {
    expect(
      collectCodeFromStringsViolations(
        'src/main/utils/worker.ts',
        `// Never ${EVAL_OPTION}.\nnew Worker(path.join(__dirname, FILE), { workerData })`,
      ),
    ).toEqual([])
    expect(
      collectCodeFromStringsViolations(
        'src/main/utils/__tests__/worker.unit.test.ts',
        `new Worker(SOURCE, { ${EVAL_OPTION} })`,
      ),
    ).toEqual([])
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
    ]) {
      expect(collectCodeFromStringsViolations('scripts/tool.ts', source), source).toEqual([])
    }
  })

  it('lets the helper and the Pi bundle smoke entry read the script path, and app code its arguments', () => {
    const read = 'const script = process.argv[1]'
    expect(collectCodeFromStringsViolations('scripts/support/direct-invocation.ts', read)).toEqual(
      [],
    )
    expect(
      collectCodeFromStringsViolations('scripts/support/pi-main-bundle-smoke-entry.ts', read),
    ).toEqual([])
    expect(collectCodeFromStringsViolations('src/main/agents/reader.ts', read)).toEqual([])
  })

  it('falls back to the text match for a file that does not parse', () => {
    const broken = `const half = (\nnew Worker(SOURCE, { ${EVAL_OPTION} })`

    expect(collectCodeFromStringsViolations('src/main/broken.ts', broken)).toHaveLength(1)
    expect(
      collectCodeFromStringsViolations('scripts/broken.ts', 'const a = (\nprocess.argv.at?.(1)'),
    ).toHaveLength(1)
  })

  it('checks code under src, scripts and packages only', () => {
    const source = `new Worker(SOURCE, { ${EVAL_OPTION} })`
    expect(collectCodeFromStringsViolations('website/src/demo.ts', source)).toEqual([])
    expect(collectCodeFromStringsViolations('scripts/notes.md', source)).toEqual([])
    expect(collectCodeFromStringsViolations('packages/pi-x/src/run.ts', source)).toHaveLength(1)
  })
})
