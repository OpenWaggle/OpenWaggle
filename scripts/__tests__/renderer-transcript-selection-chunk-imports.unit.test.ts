import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const CHAT = path.resolve(import.meta.dirname, '../../src/renderer/src/features/chat')
/**
 * Every file of the lazy chunk for quoting and copying a selection: its entry and what only that
 * reaches.
 */
const CHUNK_FILES = [
  'components/transcript-selection-chunk.ts',
  'components/TranscriptSelectionToolbar.tsx',
  'hooks/useTranscriptSelectionActions.ts',
  'lib/reply-clipboard.ts',
  'lib/transcript-clipboard.ts',
  'lib/transcript-quote-composer.ts',
  'lib/transcript-quote-payload.ts',
  'lib/transcript-quote-selection.ts',
]
/**
 * Modules with a chunk of their own already, which the chunk may share: React, the button, and the
 * bounded XML text the terminal context also writes with.
 */
const SHARED = ['react', 'react-dom', '@/shared/ui/Button', '@/shared/lib/bounded-xml-text']
const CHUNK_MODULES = new Set(
  CHUNK_FILES.map((file) => path.join(CHAT, file).replace(/\.tsx?$/u, '')),
)
/** `import … from`, `export … from`, and a side-effect `import '…'`. */
const IMPORT = /^(?:import|export) (type )?(?:[^'"]*from )?'([^']+)'/gmu

function runtimeImports(file: string) {
  return runtimeImportsIn(readFileSync(path.join(CHAT, file), 'utf8'))
}

function runtimeImportsIn(source: string) {
  return Array.from(source.matchAll(IMPORT))
    .filter((match) => match[1] === undefined)
    .map((match) => match[2] ?? '')
}

/**
 * Quoting and copying a selection is a lazy chunk, as the prompt rail is (ADR 0075). A module it
 * imports that the chat surface also loads is moved out of the chat surface's chunk into one of its
 * own, which is one more request before a chat is ready: importing what it needed added six to
 * eight. The perf budget catches that as a number; this names the import.
 */
describe('the transcript selection chunk', () => {
  it.each(CHUNK_FILES)('%s imports no code the chat surface loads', (file) => {
    const foreign = runtimeImports(file).filter(
      (specifier) =>
        !SHARED.includes(specifier) &&
        !CHUNK_MODULES.has(path.resolve(path.dirname(path.join(CHAT, file)), specifier)),
    )

    // Take a value from the chat surface through TranscriptSelectionHost instead.
    expect(foreign).toEqual([])
  })

  it('reads imports and re-exports the way they are written in these files', () => {
    expect(runtimeImports('components/transcript-selection-chunk.ts')).toContain(
      './TranscriptSelectionToolbar',
    )
    expect(runtimeImports('lib/transcript-quote-composer.ts')).toContain(
      './transcript-quote-payload',
    )
    expect(runtimeImports('lib/transcript-selection-host.ts')).toContain('./markdown-hast')
    expect(runtimeImportsIn("import './side-effect'\nimport type { T } from './types'\n")).toEqual([
      './side-effect',
    ])
  })
})
