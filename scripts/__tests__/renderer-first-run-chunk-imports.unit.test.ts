import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const RENDERER = path.resolve(import.meta.dirname, '../../src/renderer/src')
const ONBOARDING = path.join(RENDERER, 'features/onboarding')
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
/** `import … from`, `export … from`, a side-effect `import '…'`, and a dynamic `import('…')`. */
const IMPORT = /^(?:import|export) (type )?(?:[^'"]*from )?'([^']+)'/gmu
const DYNAMIC_IMPORT = /\bimport\('([^']+)'\)/gu

/** A specifier as a module path: relative to `file`, under the renderer for `@/`, else a package. */
function resolved(file: string, specifier: string) {
  if (specifier.startsWith('@/')) return path.join(RENDERER, specifier.slice(2))
  if (specifier.startsWith('.')) {
    return path.resolve(path.dirname(path.join(ONBOARDING, file)), specifier)
  }
  return specifier
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full)
    return /\.tsx?$/u.test(entry.name) ? [path.relative(ONBOARDING, full)] : []
  })
}

const DIALOG_FILES = sourceFiles(ONBOARDING).filter((file) => !FIRST_LOAD_FILES.includes(file))

function runtimeImportsIn(source: string) {
  return [
    ...Array.from(source.matchAll(IMPORT))
      .filter((match) => match[1] === undefined)
      .map((match) => match[2] ?? ''),
    ...Array.from(source.matchAll(DYNAMIC_IMPORT), (match) => match[1] ?? ''),
  ]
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
      FIRST_LOAD_MODULES.has(resolved(file, specifier)),
    )

    // Take the value from FIRST_RUN_HOST (lib/first-run-host.ts), which the gate hands the dialog.
    expect(firstLoad).toEqual([])
  })

  it("makes the gate's Settings link without the router's Link", () => {
    // `Link` in the first load splits the router's link module into a chunk of its own.
    const gate = readFileSync(path.join(ONBOARDING, 'components/FirstRunOnboarding.tsx'), 'utf8')
    expect(gate).not.toMatch(/import \{[^}]*\bLink\b[^}]*\} from '@tanstack\/react-router'/u)
  })

  it('lists every onboarding module the first load reaches', () => {
    // A new eager file left off FIRST_LOAD_FILES would be checked as dialog code.
    const firstLoadOnboarding = FIRST_LOAD_FILES.flatMap((file) =>
      runtimeImports(file)
        .map((specifier) => resolved(file, specifier))
        .filter((module) => module.startsWith(ONBOARDING)),
    )
    expect(
      firstLoadOnboarding.filter(
        (module) => !FIRST_LOAD_MODULES.has(module) && !module.endsWith('/FirstRunDialog'),
      ),
    ).toEqual([])
  })

  it('finds the dialog files and reads their imports as written', () => {
    expect(DIALOG_FILES).toEqual(
      expect.arrayContaining(['components/FirstRunDialog.tsx', 'hooks/useFirstRunModel.ts']),
    )
    expect(runtimeImports('components/FirstRunDialog.tsx')).toContain('./FirstRunModelsPage')
    expect(
      runtimeImportsIn(
        "import './side-effect'\nimport type { T } from './types'\nimport('./lazy')",
      ),
    ).toEqual(['./side-effect', './lazy'])
    expect(
      resolved('components/FirstRunDialog.tsx', '@/features/onboarding/lib/first-run-model'),
    ).toBe(path.join(ONBOARDING, 'lib/first-run-model'))
  })
})
