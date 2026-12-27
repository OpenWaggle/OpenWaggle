import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const CHAT = path.resolve(import.meta.dirname, '../../src/renderer/src/features/chat')
/** Every file of the usage-limit pause card's lazy chunk: its entry and what only that reaches. */
const CHUNK_FILES = [
  'components/UsageLimitPauseRibbon.tsx',
  'components/UsageLimitPauseAllActions.tsx',
  'components/UsageLimitPauseRows.tsx',
  'lib/usage-limit-pause-answers.ts',
]
/**
 * Modules the chunk may import: React, which has a chunk of its own, and the notice text, which
 * only lazy Settings chunks load besides this one.
 */
const SHARED = ['react', '@shared/utils/desktop-notification-copy']
const CHUNK_MODULES = new Set(
  CHUNK_FILES.map((file) => path.join(CHAT, file).replace(/\.tsx?$/u, '')),
)
/** `import … from`, `export … from`, and a side-effect `import '…'`. */
const IMPORT = /^(?:import|export) (type )?(?:[^'"]*from )?'([^']+)'/gmu

function runtimeImports(file: string) {
  return Array.from(readFileSync(path.join(CHAT, file), 'utf8').matchAll(IMPORT))
    .filter((match) => match[1] === undefined)
    .map((match) => match[2] ?? '')
}

/**
 * The usage-limit pause card is a lazy chunk (ADR 0092), as the prompt rail is (ADR 0075). A module
 * it imports that the chat surface also loads would move out of the chat surface's chunk into one
 * of its own: one more request before every chat is ready. The perf budget catches that as a
 * number; this names the import.
 */
describe('the usage-limit pause chunk', () => {
  it.each(CHUNK_FILES)('%s imports no code the chat surface loads', (file) => {
    const foreign = runtimeImports(file).filter(
      (specifier) =>
        !SHARED.includes(specifier) &&
        !CHUNK_MODULES.has(path.resolve(path.dirname(path.join(CHAT, file)), specifier)),
    )

    // Take a value from the chat surface through USAGE_LIMIT_PAUSE_HOST instead.
    expect(foreign).toEqual([])
  })

  it('reads the imports these files write', () => {
    expect(runtimeImports('components/UsageLimitPauseRibbon.tsx')).toEqual(
      expect.arrayContaining(['../lib/usage-limit-pause-answers', './UsageLimitPauseRows']),
    )
  })
})
