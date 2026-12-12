import { matchBy } from '@diegogbrisa/ts-match'
import type { WorkspaceTextFileReadResult } from '@shared/types/workspace-files'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'
import { removeDraftJournal } from '../lib/workspace-draft-journal'
import { runWorkspaceQueueOperation } from './workspace-operation-queue'
import {
  captureWorkspaceDocumentSnapshot,
  persistPendingJournal,
  preserveFailedDraft,
  type WorkspaceSaveQueueContext,
} from './workspace-save-queue'

const POST_RESTORE_NEXT_VERSION_OFFSET = 2

/** The open file as it is on disk; a Session folder that is gone fails with the Host's sentence. */
async function readDisk(context: WorkspaceSaveQueueContext) {
  const disk = await api.readWorkspaceFile(context.projectPath, context.file.path)
  // Every file read carries `previewKind`; the answer for a gone folder does not.
  if (!('previewKind' in disk)) throw new Error(disk.message)
  return disk
}

export function acceptDiskDocument(
  context: WorkspaceSaveQueueContext,
  next: WorkspaceTextFileReadResult,
) {
  context.conflict.current = false
  context.revision.current = next.revision
  context.persistedVersion.current = next.documentVersion
  context.nextVersion.current = next.documentVersion + 1
  context.pending.current = []
  context.latestContent.current = next.content
  context.latestSnapshot.current = null
  context.savedContent.current = next.content
  context.encoding.current = next.fidelity.encoding
  context.setEditorRevision(next.revision)
  context.setContent(next.content)
  context.setSavedContent(next.content)
  context.setStatus('saved')
  context.setErrorMessage(null)
  context.setConflictDiskContent(null)
  context.setNormalizationRequired(next.fidelity.lineEnding === 'mixed')
  context.setEncoding(next.fidelity.encoding)
  context.setLineEnding(next.fidelity.lineEnding)
  removeDraftJournal(window.localStorage, context.projectPath, context.file.path)
  context.queryClient.setQueryData(
    queryKeys.workspaceFile(context.projectPath, context.file.path),
    next,
  )
}

async function reloadWorkspaceDocumentNow(context: WorkspaceSaveQueueContext) {
  const contentBeforeReload = captureWorkspaceDocumentSnapshot(context)
  const next = await readDisk(context)
  if (!('content' in next)) return
  if (captureWorkspaceDocumentSnapshot(context) !== contentBeforeReload) {
    persistPendingJournal(context)
    throw new Error('The file changed while loading disk content. Your newer edits were kept.')
  }
  acceptDiskDocument(context, next)
}

export function reloadWorkspaceDocument(context: WorkspaceSaveQueueContext) {
  return runWorkspaceQueueOperation(context, () => reloadWorkspaceDocumentNow(context))
}

export async function compareWorkspaceDocumentWithDisk(context: WorkspaceSaveQueueContext) {
  const disk = await readDisk(context)
  if ('content' in disk) context.setConflictDiskContent(disk.content)
}

async function restoreWorkspaceDraftOverDiskNow(context: WorkspaceSaveQueueContext, draft: string) {
  context.latestContent.current = draft
  context.latestSnapshot.current = null
  if (context.mounted.current) context.setContent(draft)
  const disk = await readDisk(context)
  if (!('content' in disk)) return
  const version = disk.documentVersion + 1
  const result = await api.applyWorkspaceDocumentEdits({
    projectPath: context.projectPath,
    path: context.file.path,
    expectedRevision: disk.revision,
    baseVersion: disk.documentVersion,
    batches: [
      {
        version,
        changes: [{ rangeOffset: 0, rangeLength: disk.content.length, text: draft }],
      },
    ],
  })
  matchBy(result, 'status')
    .with('saved', (saved) => {
      const latestDraft = captureWorkspaceDocumentSnapshot(context)
      const hasPostRestoreEdits = latestDraft !== draft
      context.revision.current = saved.revision
      context.persistedVersion.current = saved.version
      context.nextVersion.current =
        saved.version + (hasPostRestoreEdits ? POST_RESTORE_NEXT_VERSION_OFFSET : 1)
      context.pending.current = hasPostRestoreEdits
        ? [
            {
              version: saved.version + 1,
              changes: [{ rangeOffset: 0, rangeLength: draft.length, text: latestDraft }],
            },
          ]
        : []
      context.conflict.current = false
      context.latestContent.current = latestDraft
      context.latestSnapshot.current = null
      context.savedContent.current = draft
      context.encoding.current = saved.encoding
      context.setContent(latestDraft)
      context.setEditorRevision(saved.revision)
      context.setSavedContent(draft)
      context.setEncoding(saved.encoding)
      context.setLineEnding(saved.lineEnding)
      context.setStatus(hasPostRestoreEdits ? 'dirty' : 'saved')
      context.setErrorMessage(null)
      context.setConflictDiskContent(null)
      if (hasPostRestoreEdits) {
        persistPendingJournal(context)
        context.setChangeSequence((current) => current + 1)
      } else {
        removeDraftJournal(window.localStorage, context.projectPath, context.file.path)
      }
      context.queryClient.setQueryData(
        queryKeys.workspaceFile(context.projectPath, context.file.path),
        {
          ...disk,
          content: draft,
          documentVersion: saved.version,
          revision: saved.revision,
          size: saved.size,
          modifiedAt: saved.modifiedAt,
          fidelity: {
            ...disk.fidelity,
            encoding: saved.encoding,
            lineEnding: saved.lineEnding,
          },
        },
      )
    })
    .with('conflict', (failure) => preserveFailedDraft(context, failure.message, 'conflict'))
    .with('out-of-sync', (failure) => preserveFailedDraft(context, failure.message, 'error'))
    .with('too-large', (failure) => preserveFailedDraft(context, failure.message, 'error'))
    .exhaustive()
}

export function restoreWorkspaceDraftOverDisk(context: WorkspaceSaveQueueContext) {
  const selectedDraft = captureWorkspaceDocumentSnapshot(context)
  return runWorkspaceQueueOperation(context, () =>
    restoreWorkspaceDraftOverDiskNow(context, selectedDraft),
  )
}

/**
 * Takes a newer disk revision into the editor, unless unsaved edits would be lost: then the file
 * is a conflict the person resolves, and the pending edits stay in the draft journal.
 */
export function synchronizeWorkspaceDocumentFromDisk(
  context: WorkspaceSaveQueueContext,
  file: WorkspaceTextFileReadResult,
) {
  if (file.revision === context.revision.current) return
  if (
    context.pending.current.length > 0 ||
    context.latestContent.current !== context.savedContent.current
  ) {
    context.conflict.current = true
    context.setStatus('conflict')
    context.setErrorMessage(
      'The file changed on disk. Compare it with your draft before choosing a version.',
    )
    persistPendingJournal(context)
    return
  }
  context.revision.current = file.revision
  context.persistedVersion.current = file.documentVersion
  context.nextVersion.current = file.documentVersion + 1
  context.latestContent.current = file.content
  context.latestSnapshot.current = null
  context.savedContent.current = file.content
  context.encoding.current = file.fidelity.encoding
  context.setEditorRevision(file.revision)
  context.setContent(file.content)
  context.setSavedContent(file.content)
  context.setNormalizationRequired(file.fidelity.lineEnding === 'mixed')
  context.setEncoding(file.fidelity.encoding)
  context.setLineEnding(file.fidelity.lineEnding)
}
