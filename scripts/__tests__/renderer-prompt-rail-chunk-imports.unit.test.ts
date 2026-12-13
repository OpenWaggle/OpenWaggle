import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const CHAT = path.resolve(import.meta.dirname, '../../src/renderer/src/features/chat')
/** Every file of the lazy prompt rail chunk: its component and what only that imports. */
const RAIL_FILES = [
  'components/TranscriptPromptRail.tsx',
  'lib/prompt-rail.ts',
  'lib/prompt-rail-geometry.ts',
  'lib/prompt-rail-items.ts',
  'lib/prompt-rail-marks.ts',
  'lib/prompt-rail-preview-text.ts',
]
/** Modules with a chunk of their own already, which the rail may share. */
const SHARED = ['react', '@/shared/ui/Button']
const RAIL_MODULES = RAIL_FILES.map((file) => path.basename(file).replace(/\.tsx?$/u, ''))
const IMPORT = /^import (type )?[^'"]*from '([^']+)'/gmu

function runtimeImports(file: string) {
  const source = readFileSync(path.join(CHAT, file), 'utf8')
  return Array.from(source.matchAll(IMPORT))
    .filter((match) => match[1] === undefined)
    .map((match) => match[2] ?? '')
}

/**
 * The prompt rail is a lazy chunk (ADR 0075). A module it imports that the chat surface also loads
 * is moved out of the chat surface's chunk into one of its own, which is one more request before
 * a chat is ready: importing what it needed added nine. The perf budget catches that as a number;
 * this names the import.
 */
describe('the prompt rail chunk', () => {
  it.each(RAIL_FILES)('%s imports no code the chat surface loads', (file) => {
    const foreign = runtimeImports(file).filter(
      (specifier) =>
        !SHARED.includes(specifier) && !RAIL_MODULES.includes(path.basename(specifier)),
    )

    // Take a value from the chat surface through PromptRailHost instead.
    expect(foreign).toEqual([])
  })

  it('reads imports the way they are written in these files', () => {
    expect(runtimeImports('lib/prompt-rail.ts')).toContain('./prompt-rail-marks')
    expect(runtimeImports('lib/prompt-rail-host.ts')).toContain('./transcript-rows')
  })
})
