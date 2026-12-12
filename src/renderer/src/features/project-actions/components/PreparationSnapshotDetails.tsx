import type {
  PreparationExecution,
  PreparationOperation,
  WorkspacePreparation,
} from '@shared/types/workspace-preparation'
import { useEffect, useEffectEvent } from 'react'
import { Button } from '@/shared/ui/Button'
import { PlainTextBlock } from '@/shared/ui/PlainTextBlock'
import type { useWorkspacePreparation } from '../hooks/useWorkspacePreparation'
import { workspaceSetupState } from '../lib/workspace-setup-state'
import { useActionPanelStore } from '../state/action-panel-store'
import { ProfileUpdateDisclosure } from './ProfileUpdateDisclosure'
import { SetupCommand } from './SetupCommand'

export type Mutation = ReturnType<typeof useWorkspacePreparation>['mutation']

/*
 * A setup the person decided on stays review-required at the Host, with its review sentence,
 * until the next send settles it. What it will do then is read as the launch card reads it
 * (`workspaceSetupState`), so both say the same (QA round 20).
 */
const DECIDED_SETUP_LINES = {
  'kept-off': 'Setup: kept off, it will be skipped',
  checked: 'Setup: checked, it runs when the task starts',
  none: 'Setup: none to run',
} as const

/** The line for a review-required setup the person already decided on, or null. */
function decidedSetupLine(state: WorkspacePreparation) {
  if (state.setup.status !== 'review-required') return null
  const settled = workspaceSetupState(state)
  return settled === 'kept-off' || settled === 'checked' || settled === 'none'
    ? DECIDED_SETUP_LINES[settled]
    : null
}
type Change = Exclude<PreparationOperation, { type: 'preparation' }>
const SETUP_BUTTON_LABELS: Record<PreparationExecution['status'], string> = {
  idle: 'Run setup',
  running: 'Setting up…',
  succeeded: 'Run setup',
  failed: 'Retry setup',
  skipped: 'Run setup',
  'review-required': 'Run setup',
}
export function PreparationSnapshotDetails({
  projectPath,
  multipleProfiles,
  state,
  command,
  mutation,
}: {
  readonly projectPath: string
  /** Profiles are named only once a project has more than one (ADR 0038). */
  readonly multipleProfiles: boolean
  readonly state: WorkspacePreparation
  /** What the snapshot's setup runs. */
  readonly command: string
  readonly mutation: Mutation
}) {
  const reviewable = state.snapshot.definitions.find(
    (entry) => entry.definition.phase === 'setup' && entry.review !== 'enabled',
  )
  const decided = decidedSetupLine(state)
  const blocked =
    state.setup.status === 'failed' || (state.setup.status === 'review-required' && !decided)
  // Only a change that still needs review opens the panel by itself; after "Keep it off" the
  // entry is disabled, not required, so declining never reopens it.
  const automaticReview =
    reviewable?.review === 'required' && state.setup.status === 'review-required'
  const busy = mutation.isPending || state.setup.status === 'running'
  const attemptId = state.setup.attemptId
  function apply(operation: Change) {
    mutation.mutate(operation)
  }
  function openReview(automatic: boolean) {
    if (!reviewable) return
    const definitionId = reviewable.definition.id
    useActionPanelStore.getState().openPanel({
      kind: 'review',
      projectPath,
      review: {
        entry: reviewable,
        profileName: state.snapshot.profile.name,
        showProfile: multipleProfiles,
        automatic,
        decide: (enabled) =>
          mutation.mutateAsync({
            type: 'review-snapshot',
            definitionId,
            enabled,
            expectedRevision: state.revision,
          }),
      },
    })
  }
  // A blocked worktree opens the review by itself, once per revision (ADR 0038).
  const openAutomaticReview = useEffectEvent(() => openReview(true))
  useEffect(() => {
    const panel = useActionPanelStore.getState()
    if (!automaticReview || panel.automaticReviews[state.workspaceId] === state.revision) return
    panel.markAutomaticReview(state.workspaceId, state.revision)
    openAutomaticReview()
  }, [automaticReview, state.workspaceId, state.revision])
  return (
    <>
      <SetupCommand command={command} />
      <p className="text-xs text-text-tertiary">
        {decided ?? `Setup: ${state.setup.status.replaceAll('-', ' ')}`}
      </p>
      <PreparationOutput execution={decided ? { ...state.setup, error: null } : state.setup} />
      <div className="flex flex-wrap gap-2">
        {state.setup.status === 'running' && attemptId ? (
          <Button
            disabled={mutation.isPending}
            onClick={() => apply({ type: 'stop-setup', attemptId })}
          >
            Stop setup
          </Button>
        ) : null}
        {reviewable ? (
          <Button disabled={busy} onClick={() => openReview(false)}>
            Check the setup
          </Button>
        ) : null}
        <Button
          disabled={busy || Boolean(reviewable)}
          onClick={() =>
            apply({ type: 'run-preparation', phase: 'setup', expectedRevision: state.revision })
          }
        >
          {SETUP_BUTTON_LABELS[state.setup.status]}
        </Button>
        {blocked ? (
          <Button
            disabled={busy}
            onClick={() =>
              apply({ type: 'skip-preparation', phase: 'setup', expectedRevision: state.revision })
            }
          >
            Continue anyway
          </Button>
        ) : null}
      </div>
      {state.updateAvailable ? (
        <ProfileUpdateDisclosure
          busy={busy}
          onAdopt={() => apply({ type: 'adopt-preparation', expectedRevision: state.revision })}
        />
      ) : null}
    </>
  )
}
function PreparationOutput({ execution }: { readonly execution: PreparationExecution }) {
  return (
    <>
      {execution.error ? (
        <p role="alert" className="text-xs leading-5 text-error-text">
          {execution.error}
        </p>
      ) : null}
      {execution.output ? (
        <details>
          <summary className="cursor-pointer text-xs text-text-tertiary">
            Setup output{execution.truncated ? ' · older output trimmed' : ''}
          </summary>
          <PlainTextBlock
            reason="terminal"
            className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap bg-bg p-2 text-xs"
          >
            {execution.output}
          </PlainTextBlock>
        </details>
      ) : null}
    </>
  )
}
