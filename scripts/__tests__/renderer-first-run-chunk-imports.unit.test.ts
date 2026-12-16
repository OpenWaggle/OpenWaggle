import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ONBOARDING = path.resolve(import.meta.dirname, '../../src/renderer/src/features/onboarding')
/**
 * The onboarding modules the first load holds: the gate over the Welcome screen, the app root's
 * useAutomaticModels, and what they read. Every other onboarding file is the dialog's lazy chunk.
 */
const FIRST_LOAD_FILES = [
  'index.ts',
  'components/FirstRunOnboarding.tsx',
  'hooks/useAutomaticModels.ts',
  'hooks/useFirstRunVisible.ts',
  'lib/first-run-host.ts',
  'lib/first-run-model.ts',
  'state/enabled-models-writes.ts',
  'state/first-run-store.ts',
  'state/index.ts',
]
const FIRST_LOAD_MODULES = new Set(
  FIRST_LOAD_FILES.map((file) => path.join(ONBOARDING, file).replace(/\.tsx?$/u, '')),
)
/** `import … from`, `export … from`, and a side-effect `import '…'`. */
const IMPORT = /^(?:import|export) (type )?(?:[^'"]*from )?'([^']+)'/gmu

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full)
    return /\.tsx?$/u.test(entry.name) ? [path.relative(ONBOARDING, full)] : []
  })
}

const DIALOG_FILES = sourceFiles(ONBOARDING).filter((file) => !FIRST_LOAD_FILES.includes(file))

function runtimeImportsIn(source: string) {
  return Array.from(source.matchAll(IMPORT))
    .filter((match) => match[1] === undefined)
    .map((match) => match[2] ?? '')
}

function runtimeImports(file: string) {
  return runtimeImportsIn(readFileSync(path.join(ONBOARDING, file), 'utf8'))
}

/**
 * The first-run dialog is a lazy chunk, and the app root's useAutomaticModels keeps its model rule
 * in the first load. A first-load module the dialog also imports leaves the first load's chunks
 * for one of its own: one more request at every launch (`renderer.chat-ready.requests`), as the
 * store, the model rule and the write queue did together. The perf budget catches that as a
 * number; this names the import.
 */
describe('the first-run dialog chunk', () => {
  it.each(DIALOG_FILES)('%s imports no first-load onboarding module', (file) => {
    const firstLoad = runtimeImports(file).filter((specifier) =>
      FIRST_LOAD_MODULES.has(path.resolve(path.dirname(path.join(ONBOARDING, file)), specifier)),
    )

    // Take the value from FIRST_RUN_HOST (lib/first-run-host.ts), which the gate hands the dialog.
    expect(firstLoad).toEqual([])
  })

  it("makes the gate's Settings link without the router's Link", () => {
    // `Link` in the first load splits the router's link module into a chunk of its own.
    const gate = readFileSync(path.join(ONBOARDING, 'components/FirstRunOnboarding.tsx'), 'utf8')
    expect(gate).not.toMatch(/import \{[^}]*\bLink\b[^}]*\} from '@tanstack\/react-router'/u)
  })

  it('finds the dialog files and reads their imports as written', () => {
    expect(DIALOG_FILES).toEqual(
      expect.arrayContaining(['components/FirstRunDialog.tsx', 'hooks/useFirstRunModel.ts']),
    )
    expect(runtimeImports('components/FirstRunDialog.tsx')).toContain('./FirstRunModelsPage')
    expect(runtimeImportsIn("import './side-effect'\nimport type { T } from './types'\n")).toEqual([
      './side-effect',
    ])
  })
})
