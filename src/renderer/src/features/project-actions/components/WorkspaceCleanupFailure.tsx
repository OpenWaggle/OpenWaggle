import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import type { WorktreeCleanupFailure } from '@shared/types/worktree-inventory'
import { useEffect, useEffectEvent, useRef } from 'react'
import { Button } from '@/shared/ui/Button'
import { PlainTextBlock } from '@/shared/ui/PlainTextBlock'
import { useNativeActions } from '../hooks/useNativeActions'
import { useWorkspacePreparation } from '../hooks/useWorkspacePreparation'
import { catalogErrorSentence } from '../lib/catalog-error-sentence'
import { useActionPanelStore } from '../state/action-panel-store'

function cleanupAlertMessage(
  preparation: WorkspacePreparation,
  generationMismatch: boolean,
  generationMismatchMessage: string | undefined,
) {
  if (generationMismatch) {
    return (
      generationMismatchMessage ??
      'This checkout cannot be matched to the one that captured its cleanup. Cleanup cannot run here; choose Delete anyway to remove this checkout.'
    )
  }
  if (preparation.cleanup.status === 'succeeded' || preparation.cleanup.status === 'skipped') {
    return 'Cleanup completed, but the worktree remains. Review changes or locks, then retry removal or explicitly force it.'
  }
  return (
    preparation.cleanup.error ?? 'Workspace cleanup needs attention. The worktree was retained.'
  )
}

/** Whether the Workspace changed generation since the failure, and the Host's message. */
type CleanupMismatch = Pick<
  WorktreeCleanupFailure,
  'generationMismatch' | 'generationMismatchMessage'
>

export function WorkspaceCleanupFailure(props: {
  readonly projectPath: string
  readonly initial: WorkspacePreparation
  readonly mismatch: CleanupMismatch
  readonly busy: boolean
  readonly onRetry: () => void
  readonly onDeleteAnyway: () => void
  readonly onForceRemove: () => void
}) {
  const openedReview = useRef(false)
  // Settings reads the catalog with a project-only scope; share that key (a session-scoped read
  // would fail once the worktree's session is released).
  const catalog = useNativeActions({ projectPath: props.projectPath })
  const state = useWorkspacePreparation({
    projectPath: props.projectPath,
    workspaceId: props.initial.workspaceId,
  })
  const preparation = state.data ?? props.initial
  const cleanupCompleted =
    preparation.cleanup.status === 'succeeded' || preparation.cleanup.status === 'skipped'
  const required = props.mismatch.generationMismatch
    ? undefined
    : preparation.snapshot.definitions.find(
        (entry) => entry.definition.phase === 'cleanup' && entry.review === 'required',
      )
  const busy = props.busy || state.mutation.isPending
  function openReview(automatic: boolean) {
    if (!required) return
    const definitionId = required.definition.id
    useActionPanelStore.getState().openPanel({
      kind: 'review',
      projectPath: props.projectPath,
      review: {
        entry: required,
        profileName: preparation.snapshot.profile.name,
        showProfile: (catalog.data?.profiles.length ?? 0) > 1,
        automatic,
        decide: (enabled) =>
          state.mutation.mutateAsync({
            type: 'review-snapshot',
            definitionId,
            enabled,
            expectedRevision: preparation.revision,
          }),
      },
    })
  }
  // Removal waiting on a changed shared cleanup opens the review by itself, once (ADR 0038).
  const openAutomaticReview = useEffectEvent(() => openReview(true))
  const needsReview = required !== undefined
  useEffect(() => {
    if (!needsReview || openedReview.current) return
    openedReview.current = true
    openAutomaticReview()
  }, [needsReview])
  return (
    <div className="space-y-3 border-t border-border p-4">
      {preparation.catalogError ? (
        <p role="alert" className="text-xs text-error-text">
          {catalogErrorSentence(preparation, 'Cleanup uses the saved workspace snapshot.')}
        </p>
      ) : null}
      <p role="alert" className="text-xs text-error-text">
        {cleanupAlertMessage(
          preparation,
          props.mismatch.generationMismatch === true,
          props.mismatch.generationMismatchMessage,
        )}
      </p>
      {preparation.cleanup.output ? (
        <details>
          <summary className="cursor-pointer text-xs text-text-secondary">Cleanup output</summary>
          <PlainTextBlock
            reason="terminal"
            className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap text-xs"
          >
            {preparation.cleanup.output}
          </PlainTextBlock>
        </details>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {props.mismatch.generationMismatch ? null : required ? (
          <Button disabled={busy} onClick={() => openReview(false)}>
            Check the cleanup
          </Button>
        ) : (
          <Button disabled={busy} onClick={props.onRetry}>
            {cleanupCompleted ? 'Retry removal' : 'Retry cleanup'}
          </Button>
        )}
        <details>
          <summary className="cursor-pointer py-2 text-xs text-error-text">Delete anyway…</summary>
          <p className="my-2 text-xs text-text-tertiary">
            Skip cleanup and remove this worktree. External resources created by setup may remain.
          </p>
          <Button variant="danger" disabled={busy} onClick={props.onDeleteAnyway}>
            Delete anyway
          </Button>
        </details>
        <details>
          <summary className="cursor-pointer py-2 text-xs text-error-text">Force remove…</summary>
          <p className="my-2 text-xs text-text-tertiary">
            Remove this worktree even if it has uncommitted changes or is locked. This cannot be
            undone.
          </p>
          <Button variant="danger" disabled={busy} onClick={props.onForceRemove}>
            Force remove
          </Button>
        </details>
      </div>
      {state.mutation.error ? (
        <p role="alert" className="text-xs text-error-text">
          {state.mutation.error.message}
        </p>
      ) : null}
    </div>
  )
}
