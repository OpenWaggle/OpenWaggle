import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/**
 * The preload methods behind Memory (#622): Settings > Memory and its copy on switch, Undo and Restore from a note row,
 * and the notes a Session saved, which its delete confirmation lists.
 */
export const PRELOAD_MEMORY_METHODS = [
  'listMemoryNotes',
  'manageMemoryNotes',
  'getMemoryActivityCounts',
  'selectMemoryFolder',
  'getMemoryProviderNotesCount',
  'copyMemoryNotes',
  'listMemoryImportSources',
  'previewMemoryImport',
  'importMemoryNotes',
  'chooseMemoryImportFile',
  'getSessionNoteChangeState',
  'revertSessionNoteChange',
  'listSessionSavedNotes',
] as const satisfies readonly (keyof OpenWaggleApi)[]
