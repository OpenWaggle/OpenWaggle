import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const FEATURE = path.resolve(
  import.meta.dirname,
  '../../src/renderer/src/features/change-request-links',
)
/** The feature's first-load files: the transcript's scope, the chunk loader and the types. */
const FIRST_LOAD_FILES = new Set([
  'index.ts',
  'components/ChangeRequestLinkScope.tsx',
  'lib/load-change-request-chunk.ts',
])

/**
 * Modules the first load or the chat surface holds that the chunk once imported, each moving
 * into a chunk of its own: one more request before every chat is ready
 * (`renderer.chat-ready.requests`). The chunk takes them as peers (`model/chunk-peers.ts`).
 */
const FIRST_LOAD_MODULES = [
  'lexical',
  '@lexical/',
  '@openwaggle/ts-match',
  '@/shared/hooks/useKeepPanelInsideWindow',
  '@/shared/hooks/usePressElsewhereCloses',
  '@/shared/hooks/useTopLayerPopover',
  '@/shared/hooks/useMenuKeyboard',
  '@/shared/ui/ContextMenu',
  '@/shared/ui/Spinner',
  '@/shared/utils/source-control-presentation',
  '@/queries/query-client',
  '@/shell/open-workspace-web-link',
  '@/features/chat/',
  '@/features/composer/',
]

/** `import … from` and `export … from` that are not `import type`. */
const RUNTIME_IMPORT = /^(?:import|export) (?!type )(?:[^'"]*from )?'([^']+)'/gmu

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full)
    return /\.tsx?$/u.test(entry.name) ? [path.relative(FEATURE, full)] : []
  })
}

const CHUNK_FILES = sourceFiles(FEATURE).filter(
  (file) => !FIRST_LOAD_FILES.has(file) && !file.startsWith('model/'),
)

describe('the change request chunk', () => {
  it.each(CHUNK_FILES)('%s imports no first-load module', (file) => {
    const source = readFileSync(path.join(FEATURE, file), 'utf8')
    const imported = Array.from(source.matchAll(RUNTIME_IMPORT), (match) => match[1] ?? '')

    expect(
      imported.filter((specifier) =>
        FIRST_LOAD_MODULES.some((module) => specifier === module || specifier.startsWith(module)),
      ),
    ).toEqual([])
  })

  it('has one dynamic import, so the composer and the transcript share its preload list', () => {
    const sites = sourceFiles(FEATURE).filter((file) =>
      readFileSync(path.join(FEATURE, file), 'utf8').includes(
        "import('../components/change-request-chunk')",
      ),
    )

    expect(sites).toEqual(['lib/load-change-request-chunk.ts'])
  })
})
