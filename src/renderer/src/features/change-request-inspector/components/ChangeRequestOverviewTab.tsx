import type { VcsChangeRequestDetails } from '@shared/types/git'
import { CheckCircle2, CircleAlert, CircleDashed, XCircle } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { useChangeRequestChecks } from '@/queries/change-request-reads'
import { mergeVerdict } from '../model/change-request-merge-blockers'
import { ChangeRequestDescription } from './ChangeRequestDescription'
import { ChangeRequestChangedFiles, ChangeRequestDetailSummary } from './ChangeRequestPanelDetails'
import { type InspectorContext, providerName, requestNoun } from './inspector-links'

/**
 * The merge controls, given the id of the verdict above them when it names what stops a merge (a
 * blocker, or that the request merged or closed), and null when nothing does.
 */
export type MergeControlsSlot = (verdictId: string | null) => ReactNode

function VerdictLine({ icon, children }: { readonly icon: ReactNode; readonly children: string }) {
  return (
    <li className="flex min-w-0 gap-2 text-sm text-text-primary">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="min-w-0 break-words">{children}</span>
    </li>
  )
}

/**
 * What blocks a merge, sentence by sentence. Required checks come from the checks read, which
 * this tab starts; until it answers, the request's own checks and the host's verdict stand in.
 */
function MergeBlockers({
  url,
  details,
  context,
  children,
}: {
  readonly url: string
  readonly details: VcsChangeRequestDetails
  readonly context: InspectorContext
  readonly children: MergeControlsSlot
}) {
  const headingId = useId()
  const verdictId = useId()
  const { outcome } = useChangeRequestChecks(url)
  const verdict = mergeVerdict({
    details,
    checks: outcome?.ok === true ? outcome.value.checks : details.checks,
    noun: requestNoun(context.provider),
    site: providerName(context.provider, url),
  })
  const waiting = new Set(verdict.kind === 'finished' ? [] : verdict.waiting)
  return (
    <section aria-labelledby={headingId} className="border-b border-border px-4 py-3">
      <h3 id={headingId} className="mb-2 text-xs font-semibold text-text-secondary">
        {verdict.kind === 'blocked' ? 'What blocks a merge' : 'Merge'}
      </h3>
      <ul id={verdictId} className="space-y-1.5">
        {verdict.kind === 'finished' ? (
          <VerdictLine
            icon={<CircleAlert className="size-3.5 text-text-tertiary" aria-hidden="true" />}
          >
            {verdict.sentence}
          </VerdictLine>
        ) : null}
        {verdict.kind === 'clear' ? (
          <VerdictLine icon={<CheckCircle2 className="size-3.5 text-success" aria-hidden="true" />}>
            Nothing blocks a merge.
          </VerdictLine>
        ) : null}
        {verdict.kind === 'finished'
          ? null
          : verdict.blockers.map((blocker) => (
              <VerdictLine
                key={blocker}
                icon={
                  // What waits (checks running, a review missing) looks as a running check does.
                  waiting.has(blocker) ? (
                    <CircleDashed className="size-3.5 text-warning" aria-hidden="true" />
                  ) : (
                    <XCircle className="size-3.5 text-error" aria-hidden="true" />
                  )
                }
              >
                {blocker}
              </VerdictLine>
            ))}
        {verdict.kind === 'finished'
          ? null
          : verdict.notes.map((note) => (
              <VerdictLine
                key={note}
                icon={<CircleAlert className="size-3.5 text-text-tertiary" aria-hidden="true" />}
              >
                {note}
              </VerdictLine>
            ))}
      </ul>
      {children(verdict.kind === 'clear' ? null : verdictId)}
    </section>
  )
}

/**
 * The request at a glance: what blocks its merge with the merge itself (`mergeControls`), its
 * people and head, the files it changes with the way into the Changes panel, and its description.
 */
export function ChangeRequestOverviewTab({
  url,
  details,
  context,
  currentRef,
  mergeControls,
  onOpenDiff,
}: {
  readonly url: string
  readonly details: VcsChangeRequestDetails
  readonly context: InspectorContext
  readonly currentRef: string | null
  readonly mergeControls: MergeControlsSlot
  readonly onOpenDiff: () => void
}) {
  return (
    <div>
      <MergeBlockers url={url} details={details} context={context}>
        {mergeControls}
      </MergeBlockers>
      <ChangeRequestDetailSummary details={details} />
      <ChangeRequestChangedFiles
        details={details}
        currentRef={currentRef}
        onOpenDiff={onOpenDiff}
      />
      <ChangeRequestDescription url={url} context={context} />
    </div>
  )
}
