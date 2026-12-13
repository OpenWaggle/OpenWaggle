import { WORKSPACE_FILES } from '@shared/constants/resource-limits'
import type { WorkspaceDocumentApplyInput } from '@shared/types/workspace-files'

/**
 * Refuses a document edit request with more changes or more inserted text than one save takes.
 * The window checks it before sending the request to the Session Host, and the Host again.
 */
export function assertBoundedDocumentEditWorkload(
  input: Pick<WorkspaceDocumentApplyInput, 'batches'>,
) {
  let changeCount = 0
  let insertedCodeUnits = 0
  for (const batch of input.batches) {
    changeCount += batch.changes.length
    if (changeCount > WORKSPACE_FILES.DOCUMENT_EDIT_CHANGE_LIMIT) {
      throw new Error('Document edit request contains too many changes.')
    }
    for (const change of batch.changes) {
      insertedCodeUnits += change.text.length
      if (insertedCodeUnits > WORKSPACE_FILES.DOCUMENT_EDIT_INSERT_CODE_UNIT_LIMIT) {
        throw new Error('Document edit request inserts too much text.')
      }
    }
  }
}
