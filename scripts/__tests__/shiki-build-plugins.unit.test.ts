import { describe, expect, it } from 'vitest'
import { isPierreHighlightsImport } from '../vite/pierre-shiki-only'
import { sharedShikiPath, sharedShikiResource } from '../vite/shared-shiki-resources'

const NODE_MODULES = '/repo/node_modules/.bun/pkg/node_modules'

describe('sharedShikiResource', () => {
  it('maps grammars, themes and the inlined engine to their shared path', () => {
    const cases = [
      [`${NODE_MODULES}/@shikijs/langs/dist/typescript.mjs`, 'shiki/langs/typescript.js'],
      [`${NODE_MODULES}/@shikijs/langs/dist/objective-c.mjs`, 'shiki/langs/objective-c.js'],
      [`${NODE_MODULES}/@shikijs/themes/dist/github-dark.mjs`, 'shiki/themes/github-dark.js'],
      [
        `${NODE_MODULES}/@shikijs/engine-oniguruma/dist/wasm-inlined.mjs`,
        'shiki/engine/wasm-inlined.js',
      ],
      ['C:\\repo\\node_modules\\@shikijs\\langs\\dist\\vue.mjs', 'shiki/langs/vue.js'],
    ] as const
    for (const [file, expected] of cases) {
      const resource = sharedShikiResource(file)
      expect(resource && sharedShikiPath(resource)).toBe(expected)
    }
  })

  it('leaves every other module to the bundler', () => {
    for (const file of [
      `${NODE_MODULES}/shiki/dist/core.mjs`,
      `${NODE_MODULES}/@shikijs/engine-oniguruma/dist/index.mjs`,
      `${NODE_MODULES}/@shikijs/langs/dist/index.mjs.map`,
      '/repo/src/renderer/src/shared/lib/syntax/syntax.worker.ts',
    ]) {
      expect(sharedShikiResource(file)).toBeNull()
    }
  })
})

describe('isPierreHighlightsImport', () => {
  const pierre = `${NODE_MODULES}/@pierre/diffs/dist/highlighter/shared_highlighter.js`

  it("matches Pierre's highlights backend and its theme package", () => {
    expect(isPierreHighlightsImport('./backends/highlights.js', pierre)).toBe(true)
    expect(
      isPierreHighlightsImport(
        './highlights-CpZm9DAR.js',
        `${NODE_MODULES}/@pierre/diffs/dist/worker/worker.js`,
      ),
    ).toBe(true)
    expect(isPierreHighlightsImport('@pierre/highlights/themes/loader', pierre)).toBe(true)
  })

  it("leaves Pierre's Shiki path and other importers alone", () => {
    expect(isPierreHighlightsImport('./backends/shiki.js', pierre)).toBe(false)
    expect(isPierreHighlightsImport('./highlights.js', '/repo/src/renderer/src/app.ts')).toBe(false)
    expect(isPierreHighlightsImport('./highlights.js', undefined)).toBe(false)
  })
})
