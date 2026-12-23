import { scopedInvoke } from './electron-transport'

const memory = scopedInvoke('memory:')

/**
 * The Memory page (#622, ADR 0097): the notes page, the providers, copy and import the Session Host
 * serves, and the window's folder and import file dialogs.
 */
export const memoryApi = {
  listMemoryNotes: memory('list-notes'),
  manageMemoryNotes: memory('manage-notes'),
  openMemoryNoteLink: memory('open-note-link'),
  revokeMemoryNoteLinkScheme: memory('revoke-note-link-scheme'),
  getMemoryActivityCounts: memory('activity-counts'),
  selectMemoryFolder: memory('select-folder'),
  listMemoryProviders: memory('list-providers'),
  updateMemoryProviders: memory('update-providers'),
  countMemoryProviderNotes: memory('provider-notes-count'),
  copyMemoryNotes: memory('copy-notes'),
  listMemoryImportSources: memory('import-sources'),
  previewMemoryImport: memory('import-preview'),
  importMemoryNotes: memory('import-notes'),
  chooseMemoryImportFile: memory('choose-import-file'),
}
