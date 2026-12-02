import { describe, expect, it } from 'vitest'
import {
  collectJavaScriptFileViolations,
  collectJavaScriptTextImportViolations,
} from '../standards/javascript-files'

// Built at runtime so this file's own text holds no import of JavaScript as text.
const RAW = ['?', 'raw'].join('')

describe('no JavaScript files', () => {
  it.each([
    'src/main/probe.js',
    'scripts/tool.mjs',
    'tests/fixtures/package-smoke/smoke.cjs',
    'src/renderer/src/App.jsx',
    'fixtures/extensions/x/src/provider.js',
    'src/main/inline-visualization-assets/host-runtime.js.raw',
    'scripts/probe.mjs.txt',
    '.pi/extensions/guard.js',
    // The input is the repository's file list, which never holds an installed node_modules: a
    // tracked file under a folder of that name is ours.
    'x/node_modules/y.js',
    'node_modules/x/index.js',
  ])('rejects %s', (file) => {
    expect(collectJavaScriptFileViolations(file)).toEqual([
      expect.objectContaining({ file, message: expect.stringContaining('Write it in TypeScript') }),
    ])
  })

  it.each([
    'src/main/probe.ts',
    'src/main/probe.d.ts',
    'packages/x/src/index.mts',
    'packages/x/src/index.cts',
    'src/renderer/src/App.tsx',
    'packages/x/tsconfig.cjs.json',
    'docs/notes.js.md',
  ])('accepts %s', (file) => {
    expect(collectJavaScriptFileViolations(file)).toEqual([])
  })

  it('rejects JavaScript imported as text, and names the import', () => {
    const contents = [
      `import core from '../node_modules/@floating-ui/core/dist/core.umd.min.js${RAW}'`,
      `const runtime = await import('./runtime.mjs${RAW}')`,
      `import css from './host.css${RAW}'`,
      "import worker from './parser.ts?worker'",
      `// import old from './old.js${RAW}'`,
    ].join('\n')

    expect(
      collectJavaScriptTextImportViolations('src/main/visualize.ts', contents).map(
        (violation) => violation.detail,
      ),
    ).toEqual([
      `../node_modules/@floating-ui/core/dist/core.umd.min.js${RAW}`,
      `./runtime.mjs${RAW}`,
    ])
  })

  it('reads code files only, a tracked one under a node_modules folder included', () => {
    const contents = `import core from './core.js${RAW}'`
    expect(collectJavaScriptTextImportViolations('docs/guide.md', contents)).toEqual([])
    expect(collectJavaScriptTextImportViolations('x/node_modules/y.ts', contents)).toHaveLength(1)
  })
})
