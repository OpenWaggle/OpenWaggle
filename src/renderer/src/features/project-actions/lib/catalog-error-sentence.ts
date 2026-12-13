import type { WorkspacePreparation } from '@shared/types/workspace-preparation'

/**
 * What a Workspace's catalog error reads, with `snapshotUse` saying what still runs from the saved
 * snapshot. A deleted Session folder is the Host's sentence alone: the snapshot cannot run there
 * either, and the project configuration was never the problem.
 */
export function catalogErrorSentence(
  preparation: Pick<WorkspacePreparation, 'catalogError' | 'catalogErrorCode'>,
  snapshotUse: string,
) {
  return preparation.catalogErrorCode === 'folder-missing'
    ? preparation.catalogError
    : `Current project configuration: ${preparation.catalogError ?? ''} ${snapshotUse}`
}
