import { describe, expect, it } from 'vitest'
import { chunkEvaluationOrderFailure } from '../vite/chunk-evaluation-order-plugin'

const PAGE = '/app/src/renderer/index.html'

/** A built chunk as the plugin reads it from Rolldown's bundle. */
function chunk(
  code: string,
  moduleIds: readonly string[],
  extra: {
    readonly name?: string
    readonly isEntry?: boolean
    readonly facadeModuleId?: string
  } = {},
) {
  return {
    code,
    moduleIds,
    name: 'chunk',
    dynamicImports: [],
    isEntry: false,
    facadeModuleId: null,
    ...extra,
  }
}

const ENTRY = { isEntry: true, facadeModuleId: PAGE }

/** A clean bundle: the entry imports the group, which imports nothing back. */
function cleanBundle() {
  return {
    'assets/index.js': chunk('import{g}from"./first-load-shared.js";g()', [], ENTRY),
    'assets/first-load-shared.js': chunk('function g(){}export{g}', [], {
      name: 'first-load-shared',
    }),
  }
}

describe('chunkEvaluationOrderFailure', () => {
  it('passes a clean bundle', () => {
    expect(chunkEvaluationOrderFailure(cleanBundle(), PAGE, ['first-load-shared'])).toBeNull()
  })

  it('fails without an entry chunk built from the page', () => {
    const { 'assets/index.js': _entry, ...rest } = cleanBundle()

    expect(chunkEvaluationOrderFailure(rest, PAGE, [])).toMatch(
      /^No entry chunk is built from \/app\/src\/renderer\/index\.html\. Vite inlines/u,
    )
  })

  it('fails when no chunk carries an isolated name, or two do', () => {
    expect(chunkEvaluationOrderFailure(cleanBundle(), PAGE, ['sidebar'])).toMatch(
      /^No chunk is named sidebar: /u,
    )
    const twice = {
      ...cleanBundle(),
      'assets/lazy.js': chunk('', [], { name: 'first-load-shared' }),
    }
    expect(chunkEvaluationOrderFailure(twice, PAGE, ['first-load-shared'])).toContain(
      'first-load-shared (assets/first-load-shared.js, assets/lazy.js)',
    )
  })

  it('fails when an isolated chunk sits in a cycle that reads nothing early', () => {
    const bundle = {
      ...cleanBundle(),
      'assets/first-load-shared.js': chunk('import"./index.js";function g(){}export{g}', [], {
        name: 'first-load-shared',
      }),
    }

    expect(chunkEvaluationOrderFailure(bundle, PAGE, ['first-load-shared'])).toBe(
      [
        'A chunk that must sit in no chunk cycle sits in one. Its module order is then luck, even while nothing reads an import early:',
        '  assets/first-load-shared.js: assets/first-load-shared.js > assets/index.js > assets/first-load-shared.js',
        'A member of its group in scripts/vite/renderer-chunk-groups.ts imports app code whose chunk imports the group back. Add that code to the group with what it imports, or leave the member out.',
      ].join('\n'),
    )
  })

  it('names the minified export names and the source modules of both chunks of an early read', () => {
    const bundle = {
      'assets/index.js': chunk('import"./s.js";', ['/app/src/renderer/src/main.tsx'], {
        isEntry: true,
        facadeModuleId: PAGE,
      }),
      'assets/s.js': chunk('import"./v.js";const t=1;export{t as Ct}', [
        '/app/node_modules/effect/dist/Brand.js',
        '/app/src/shared/types/brand.ts',
        '/app/src/shared/types/llm.ts',
        '/app/src/shared/types/settings.ts',
        '/app/src/renderer/src/features/settings/state/preferences-store.ts',
        '/app/src/renderer/src/features/providers/state/provider-store.ts',
      ]),
      'assets/v.js': chunk('import{Ct as s}from"./s.js";const v=brand(s);export{v}', [
        '/app/src/shared/schemas/waggle.ts',
      ]),
    }

    const failure = chunkEvaluationOrderFailure(bundle, PAGE, [])

    expect(failure).toContain("The names are the build's minified export names")
    expect(failure).toContain(
      '  assets/v.js reads Ct from assets/s.js (load order: assets/index.js > assets/s.js > assets/v.js > assets/s.js)\n' +
        '    assets/v.js holds src/shared/schemas/waggle.ts\n' +
        '    assets/s.js holds src/shared/types/brand.ts, src/shared/types/llm.ts, src/shared/types/settings.ts, src/renderer/src/features/settings/state/preferences-store.ts, and 1 more\n',
    )
  })
})
