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

describe('chunkEvaluationOrderFailure', () => {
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
