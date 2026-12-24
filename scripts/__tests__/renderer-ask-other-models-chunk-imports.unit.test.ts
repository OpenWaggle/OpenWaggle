import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const FEATURE = path.resolve(import.meta.dirname, '../../src/renderer/src/features/parallel-waggle')
/** The picker's chunk: the dialog and the list rules it alone uses. */
const CHUNK_FILES = ['components/AskOtherModelsDialog.tsx', 'lib/ask-other-models.ts']
const HOST = 'components/AskOtherModelsHost.tsx'
/**
 * What the chunk may import at run time: React, an icon, the plain UI parts and its own list
 * rules. Each is a whole chunk of the first load already (Button, ModalDialog, Select,
 * NumberStepper) or the picker's own.
 */
const ALLOWED = [
  /^react$/u,
  /^lucide-react$/u,
  /^@\/shared\/ui\/(?:Button|ModalDialog|NumberStepper|Select)$/u,
  /^\.\.\/lib\/ask-other-models$/u,
]
/** `import … from`, `export … from` and a side-effect `import '…'`, without type-only ones. */
const IMPORT = /^(?:import|export) (type )?(?:[^'"]*from )?'([^']+)'/gmu

function runtimeImports(file: string) {
  const source = readFileSync(path.join(FEATURE, file), 'utf8')
  return Array.from(source.matchAll(IMPORT))
    .filter((match) => match[1] === undefined)
    .map((match) => match[2] ?? '')
}

/**
 * The Ask other models picker is one lazy chunk. Rolldown puts each module a lazy chunk shares
 * with the first load in a chunk of the modules that reach it, so a module the picker imports
 * that the first load reaches too leaves its old chunk for a new one the first load requests
 * (`renderer.chat-ready.requests` and `.chunks`). The first attempt imported the model list, the
 * group queries and the navigation hook, and added 9 of each; they now come as props from the
 * host (`AskOtherModelsHost`), as the first-run dialog's do. The perf budget catches it as a
 * number; this names the import.
 */
describe('the Ask other models picker chunk', () => {
  it.each(CHUNK_FILES)(
    '%s imports only what its chunk owns or the first load holds whole',
    (file) => {
      const outside = runtimeImports(file).filter(
        (specifier) => !ALLOWED.some((pattern) => pattern.test(specifier)),
      )

      // Take the value as a prop from the host instead.
      expect(outside).toEqual([])
    },
  )

  it('is loaded only by the host, at one call site', () => {
    const source = readFileSync(path.join(FEATURE, HOST), 'utf8')

    expect(source.match(/import\('\.\/AskOtherModelsDialog'\)/gu)).toHaveLength(1)
    expect(runtimeImports(HOST)).not.toContain('./AskOtherModelsDialog')
  })

  it('reads imports as written', () => {
    expect(runtimeImports(CHUNK_FILES[0] ?? '')).toContain('../lib/ask-other-models')
  })
})
