import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/**
 * The preload methods behind Memory (#622): Settings > Memory, Undo and Restore from a note row,
 * and the notes a Session saved, which its delete confirmation lists.
 */
export const PRELOAD_MEMORY_METHODS = [
  'listMemoryNotes',
  'manageMemoryNotes',
  'getMemoryActivityCounts',
  'selectMemoryFolder',
  'getSessionNoteChangeState',
  'revertSessionNoteChange',
  'listSessionSavedNotes',
] as const satisfies readonly (keyof OpenWaggleApi)[]
