import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/**
 * The preload methods behind Memory (#622, ADR 0097): the Memory page, its providers, copy and
 * import, Undo and Restore from a note row, and the notes a Session saved, which its delete
 * confirmation lists.
 */
export const PRELOAD_MEMORY_METHODS = [
  'listMemoryNotes',
  'manageMemoryNotes',
  'openMemoryNoteLink',
  'revokeMemoryNoteLinkScheme',
  'getMemoryActivityCounts',
  'selectMemoryFolder',
  'listMemoryProviders',
  'updateMemoryProviders',
  'countMemoryProviderNotes',
  'copyMemoryNotes',
  'listMemoryImportSources',
  'previewMemoryImport',
  'importMemoryNotes',
  'chooseMemoryImportFile',
  'getSessionNoteChangeState',
  'revertSessionNoteChange',
  'listSessionSavedNotes',
] as const satisfies readonly (keyof OpenWaggleApi)[]
