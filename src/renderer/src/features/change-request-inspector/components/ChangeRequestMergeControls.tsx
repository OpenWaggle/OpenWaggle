import type { ChangeRequestWrite } from '@shared/types/change-request-write'
import type { VcsChangeRequestDetails } from '@shared/types/git'
import { GitMerge } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { type DetailWrite } from '@/features/change-request-detail/hooks'
import { answerSentence } from '@/features/change-request-detail/model'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import { MERGE_METHOD_LABEL } from '../model/merge-method-labels'
import { ChangeRequestMoreActions } from './ChangeRequestMoreActions'
import { ChangeRequestWebsiteButton } from './ChangeRequestWebsiteButton'
import { openOnLabel, providerName, requestNoun } from './inspector-links'
import type { ChangeRequestPanelController } from './use-change-request-panel-controller'
import type { InspectorUnlink } from './use-inspector-unlink'
import { useInspectorWrite } from './use-inspector-write'

/** The merge method, Merge, both off whenever a merge cannot run, and the "More actions" menu. */
function MergeRow({
  controller,
  selected,
  describedBy,
  actions,
}: {
  readonly controller: ChangeRequestPanelController
  readonly selected: VcsChangeRequestDetails
  readonly describedBy: string | undefined
  readonly actions: ReactNode
}) {
  return (
    <div className="flex gap-2">
      <label className="sr-only" htmlFor="change-request-merge-method">
        Merge method
      </label>
      <Select
        id="change-request-merge-method"
        selectSize="xs"
        // Off with Merge, and drawn as off as Merge is: the shared Select draws no disabled look.
        className="min-w-0 flex-1 disabled:cursor-not-allowed disabled:opacity-50"
        value={controller.effectiveMethod}
        disabled={!controller.mergeAllowed}
        aria-disabled={!controller.mergeAllowed || controller.merging}
        onChange={(event) => {
          if (controller.merging) return
          const next = selected.merge.methods.find((candidate) => candidate === event.target.value)
          if (next) controller.setMethod(next)
        }}
      >
        {selected.merge.methods.map((value) => (
          <option key={value} value={value}>
            {MERGE_METHOD_LABEL[value]}
          </option>
        ))}
      </Select>
      <Button
        variant="primary"
        disabled={!controller.mergeAllowed}
        aria-disabled={!controller.mergeAllowed || controller.merging}
        aria-describedby={describedBy}
        onClick={() => {
          if (controller.mergeAllowed && !controller.merging) controller.merge()
        }}
        leftIcon={<GitMerge className="size-3.5" aria-hidden="true" />}
      >
        {controller.merging ? 'Merging…' : 'Merge'}
      </Button>
      {actions}
    </div>
  )
}

/** Whether the host names a method to merge with: TanStack Source names none for a refused merge. */
function offersMethod(selected: VcsChangeRequestDetails) {
  return selected.merge.methods.length > 0
}

/**
 * What the last write or unlink from "More actions" answered, when it needs saying: a refusal or
 * a failure.
 */
function ActionsAnswer({
  write,
  unlink,
  site,
}: {
  readonly write: DetailWrite
  readonly unlink: InspectorUnlink | null
  readonly site: string
}) {
  // The inspector has no Commits or Code tab: new commits are read on the host.
  const sentence =
    unlink?.failure ?? (write.answer === null ? null : answerSentence(write.answer, `on ${site}`))
  return (
    <div role="alert" className="empty:hidden">
      {sentence === null ? null : <p className="text-xs text-error-text">{sentence}</p>}
    </div>
  )
}

/** What describes an off Merge: the verdict above, when there is one. */
function offDescription(controller: ChangeRequestPanelController, verdictId: string | null) {
  return controller.mergeAllowed ? undefined : (verdictId ?? undefined)
}

/** Merge's progress or outcome, said politely; nothing on screen while there is none. */
function MergeStatus({ controller }: { readonly controller: ChangeRequestPanelController }) {
  const mergeStatus = controller.merging ? 'Merging…' : (controller.mergeMessage ?? '')
  return (
    <output
      aria-live="polite"
      aria-atomic="true"
      className={mergeStatus ? 'block text-xs text-text-secondary' : 'sr-only'}
    >
      {mergeStatus}
    </output>
  )
}

/** The request on its host, with "More actions" beside it where no Merge row holds them. */
function WebsiteRow({
  controller,
  selected,
  actions,
}: {
  readonly controller: ChangeRequestPanelController
  readonly selected: VcsChangeRequestDetails
  /** The menu, where Merge does not show; null where the Merge row holds it. */
  readonly actions: ReactNode
}) {
  const website = (
    <ChangeRequestWebsiteButton
      fullWidth
      ownerKey={controller.ownerKey}
      url={selected.url}
      label={openOnLabel(controller.snapshot?.provider.id ?? null, selected.url)}
    />
  )
  if (actions === null) return website
  return (
    <div className="flex gap-2">
      <div className="min-w-0 flex-1">{website}</div>
      {actions}
    </div>
  )
}

/**
 * Auto-merge with the method chosen beside Merge, pinned to the head the inspector shows, as Merge
 * is; null while that head is unknown.
 */
function autoMergeStart(
  controller: ChangeRequestPanelController,
  selected: VcsChangeRequestDetails,
) {
  if (!selected.headCommit) return null
  const start: ChangeRequestWrite = {
    action: 'enable-auto-merge',
    method: controller.effectiveMethod,
    expectedHeadCommit: selected.headCommit,
  }
  return start
}

interface MergeControlsProps {
  readonly controller: ChangeRequestPanelController
  readonly verdictId: string | null
  readonly unlink: InspectorUnlink | null
}

function SelectedMergeControls({
  controller,
  selected,
  verdictId,
  unlink,
}: MergeControlsProps & { readonly selected: VcsChangeRequestDetails }) {
  const reasonId = useId()
  const write = useInspectorWrite(selected.url, () => controller.query.refetch())
  const finished = selected.state === 'merged' || selected.state === 'closed'
  const reason = controller.mergeDisabledReason
  const showsReason = reason !== null && verdictId === null && !finished
  const merges = !finished && offersMethod(selected)
  const actions = (
    <ChangeRequestMoreActions
      url={selected.url}
      write={write}
      unlink={unlink}
      noun={requestNoun(controller.snapshot?.provider.id ?? null)}
      autoMergeStart={autoMergeStart(controller, selected)}
    />
  )
  return (
    <div className="mt-3 space-y-2">
      {merges ? (
        <MergeRow
          controller={controller}
          selected={selected}
          describedBy={showsReason ? reasonId : offDescription(controller, verdictId)}
          actions={actions}
        />
      ) : null}
      {showsReason ? (
        <p id={reasonId} className="text-xs text-text-secondary">
          {reason}
        </p>
      ) : null}
      <MergeStatus controller={controller} />
      <ActionsAnswer
        write={write}
        unlink={unlink}
        site={providerName(controller.snapshot?.provider.id ?? null, selected.url)}
      />
      <WebsiteRow controller={controller} selected={selected} actions={merges ? null : actions} />
    </div>
  )
}

/**
 * The merge method, Merge itself, the request's other actions ("More actions") and the provider's
 * page. When Merge is off, the verdict above says why and describes it (`verdictId`): the host's
 * reason would repeat its blockers in other words (a draft, conflicts, a failed required check, a
 * merge), so it shows under Merge only when the verdict names none. A merged or closed request has
 * no merge to make, and a host that names no method offers none, so only its page shows, with
 * "More actions" beside it.
 */
export function ChangeRequestMergeControls({ controller, verdictId, unlink }: MergeControlsProps) {
  const selected = controller.selected
  if (!selected) return null
  return (
    <SelectedMergeControls
      controller={controller}
      selected={selected}
      verdictId={verdictId}
      unlink={unlink}
    />
  )
}
