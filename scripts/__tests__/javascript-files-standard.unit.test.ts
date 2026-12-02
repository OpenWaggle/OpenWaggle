import { describe, expect, it } from 'vitest'
import { collectViolationsForFile, isScanned } from '../check-repository-standards'
import {
  collectInlineScriptViolations,
  collectJavaScriptFileViolations,
  collectJavaScriptShebangViolations,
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

describe('no JavaScript by shebang', () => {
  it.each([
    ['scripts/release-tool', '#!/usr/bin/env node\nconsole.log(1)'],
    ['bin/openwaggle', '#!/usr/local/bin/node --no-warnings\n'],
    ['bin/tool', '#!/usr/bin/env -S bun --silent\n'],
    ['bin/tool', '#!/usr/bin/env deno\n'],
    ['scripts/setup.sh', '#!/usr/bin/env nodejs\n'],
  ])('rejects %s run as JavaScript: %s', (file, contents) => {
    expect(collectJavaScriptShebangViolations(file, contents)).toEqual([
      expect.objectContaining({ file, message: expect.stringContaining('shebang') }),
    ])
  })

  it.each([
    // tsx and ts-node run TypeScript, and a TypeScript file may name any runtime.
    ['bin/tool', '#!/usr/bin/env tsx\n'],
    ['bin/tool', '#!/usr/bin/env -S npx ts-node\n'],
    ['scripts/tool.ts', '#!/usr/bin/env node\n'],
    ['scripts/tool.mts', '#!/usr/bin/env bun\n'],
    ['.husky/pre-push', '#!/bin/sh\nbun run verify'],
    ['bin/tool', '#!/usr/bin/env nodemon\n'],
    ['LICENSE', 'MIT License\n#!/usr/bin/env node'],
  ])('accepts %s: %s', (file, contents) => {
    expect(collectJavaScriptShebangViolations(file, contents)).toEqual([])
  })
})

describe('no inline JavaScript in an HTML page', () => {
  it.each([
    '<script>boot()</script>',
    '<script type="module">import "./x"</script>',
    "<script type='text/javascript'>boot()</script>",
    '<script type="application/javascript">boot()</script>',
    '<SCRIPT defer>\n  boot()\n</SCRIPT>',
  ])('rejects %s', (script) => {
    const page = `<!doctype html>\n<html>\n${script}\n</html>`
    expect(collectInlineScriptViolations('src/renderer/index.html', page)).toEqual([
      expect.objectContaining({ detail: 'src/renderer/index.html:3' }),
    ])
  })

  it.each([
    '<script type="module" src="./src/main.tsx"></script>',
    '<script src="./boot.ts"></script>',
    '<script type="application/json" id="state">{"a": 1}</script>',
    '<script type="importmap">{"imports": {}}</script>',
    '<script type="application/ld+json">{"@type": "Thing"}</script>',
    '<script></script>',
    '<!-- <script>old()</script> -->',
    '<iframe srcdoc="&lt;script&gt;boot()&lt;/script&gt;"></iframe>',
  ])('accepts %s', (script) => {
    expect(collectInlineScriptViolations('src/renderer/index.html', script)).toEqual([])
  })

  it('reads HTML pages only', () => {
    expect(collectInlineScriptViolations('docs/guide.md', '<script>boot()</script>')).toEqual([])
  })
})

describe('which files the no-JavaScript rules read', () => {
  it.each([
    'x/node_modules/y.ts',
    'node_modules/x/index.ts',
    'scripts/setup.bash',
    'scripts/release-tool',
    'src/renderer/index.html',
  ])('reads %s', (file) => {
    expect(isScanned(file)).toBe(true)
  })

  it.each(['dist/x.ts', 'out/main/index.ts', 'website/dist/page.html'])('skips %s', (file) => {
    expect(isScanned(file)).toBe(false)
  })

  it('runs only the no-JavaScript rules on a file under a node_modules folder', () => {
    const contents = `eval(code)\nimport core from './core.js${RAW}'`
    const messages = collectViolationsForFile('x/node_modules/y.ts', contents).map(
      (violation) => violation.message.split('.')[0],
    )
    expect(messages).toEqual([
      expect.stringContaining('[eval-call] eval runs a string as JavaScript'),
      'JavaScript imported as text (?raw)',
    ])
  })

  it('runs the shebang rule on an extensionless file', () => {
    expect(collectViolationsForFile('bin/tool', '#!/usr/bin/env node\n')).toEqual([
      expect.objectContaining({ message: expect.stringContaining('shebang') }),
    ])
  })
})
