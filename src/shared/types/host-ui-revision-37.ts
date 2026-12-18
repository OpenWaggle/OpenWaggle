import type { IpcInvokeChannel } from './ipc'

/**
 * The first-run dialog ships with revision 37 too, added before it shipped
 * (docs/specs/first-run-onboarding.md): finding and connecting an Ollama on the Host's computer and
 * writing the sample project there (ADR 0079). With it comes `agent-definitions:discover-imports`,
 * listed below, which finds the Agent definitions other tools keep there, planned for import.
 */
export const HOST_UI_REVISION_37_FIRST_RUN_CHANNELS = [
  'first-run:detect-ollama',
  'first-run:connect-ollama',
  'first-run:prepare-sample-project',
] as const satisfies readonly IpcInvokeChannel[]
/**
 * Memory ships with revision 37 (#622): Undo and Restore of a `save_note` change from its row in
 * the conversation and the read of where it stands; Settings > Memory's notes page (one set of
 * notes, the changes the page makes, and the local counts); and the notes Sessions saved, which
 * their delete confirmation offers to delete too. Choosing where notes are kept (decisions 5 and 24)
 * joined it before it shipped: the notes a provider holds, and the copy on switch. So did the import
 * from other tools (slice 16): the memory files found, one split into draft notes, and the import.
 */
export const HOST_UI_REVISION_37_REQUIRED_CHANNELS = [
  'sessions:note-change-state',
  'sessions:revert-note-change',
  'sessions:list-saved-notes',
  'memory:list-notes',
  'memory:manage-notes',
  'memory:activity-counts',
  'memory:provider-notes-count',
  'memory:copy-notes',
  'memory:import-sources',
  'memory:import-preview',
  'memory:import-notes',
  ...HOST_UI_REVISION_37_FIRST_RUN_CHANNELS,
  'agent-definitions:discover-imports',
] as const satisfies readonly IpcInvokeChannel[]
/**
 * Arguments existing channels gained in revision 37: `sessions:delete-archived-sessions`' second
 * argument, whose `deleteSavedNotes` deletes the notes the Sessions saved too. `sessions:delete`
 * already had its options argument (revision 24); its `deleteSavedNotes` is a field of it, which
 * `requiredHostUiRevision` checks itself. Both results carry `savedNotes` from 37.
 */
export const HOST_UI_REVISION_37_ARGUMENT_COUNTS = {
  'sessions:delete-archived-sessions': 2,
} as const satisfies Partial<Record<IpcInvokeChannel, number>>
