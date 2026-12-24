import type { ParallelWaggleGroupId, ParallelWaggleMemberId } from '@shared/types/brand'
import { MIN_ATTEMPTS_PER_GROUP } from '@shared/constants/parallel-waggle'
import type {
  ParallelWaggleAttemptMember,
  ParallelWaggleGroupSummary,
} from '@shared/types/parallel-waggle'
import { GitMerge } from 'lucide-react'
import { useState } from 'react'
import { useNow } from '@/shared/hooks/useNow'
import { useFuseFlow } from '../hooks/useFuseFlow'
import { useKeepCancelFocus } from '../hooks/useKeepCancelFocus'
import { useModelName } from '../hooks/useModelName'
import { useOverviewActions } from '../hooks/useOverviewActions'
import { useParallelWaggleGroup } from '../hooks/useParallelWaggleGroups'
import { useParallelWaggleNavigation } from '../hooks/useParallelWaggleNavigation'
import { attemptsOf, fusionsOf, memberIsDone } from '../lib/parallel-waggle-groups'
import { AddModelPopover } from './AddModelPopover'
import { AttemptCard, FusedResultCard, type MemberCardActions } from './MemberCards'
import { OverviewBar } from './OverviewBar'
import { OverviewHeader } from './OverviewHeader'
import { PromptCaption } from './PromptCaption'

function GroupGone({ loaded }: { readonly loaded: boolean }) {
  return (
    <output className="flex size-full items-center justify-center text-sm text-text-tertiary">
      {loaded ? 'This Parallel Waggle is no longer a group.' : 'Loading…'}
    </output>
  )
}

function SectionTitle({ children }: { readonly children: string }) {
  return (
    <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-text-secondary">
      <GitMerge aria-hidden="true" className="size-3.5 text-accent" />
      {children}
    </div>
  )
}

function AttemptsGrid({
  attempts,
  nameOf,
  now,
  actions,
  fuse,
  showVariantBadge,
}: {
  readonly attempts: readonly ParallelWaggleAttemptMember[]
  readonly nameOf: ReturnType<typeof useModelName>
  readonly now: number
  readonly actions: MemberCardActions
  readonly fuse: ReturnType<typeof useFuseFlow>
  readonly showVariantBadge: boolean
}) {
  return (
    <div className="grid grid-cols-1 gap-3 @min-[640px]/settings:grid-cols-2 @min-[960px]/settings:grid-cols-3">
      {attempts.map((attempt) => (
        <AttemptCard
          key={attempt.id}
          member={attempt}
          name={nameOf(attempt.model)}
          now={now}
          actions={actions}
          showVariantBadge={showVariantBadge}
          selection={
            fuse.active
              ? {
                  checked: fuse.selectedIds.has(attempt.id),
                  selectable: memberIsDone(attempt),
                  onToggle: () => fuse.toggle(attempt.id),
                }
              : null
          }
        />
      ))}
    </div>
  )
}

function VariantAttemptSections({
  variants,
  attempts,
  nameOf,
  now,
  cardActions,
  fuse,
  busy,
  onAddModel,
}: {
  readonly variants: NonNullable<ParallelWaggleGroupSummary['variants']>
  readonly attempts: readonly ParallelWaggleAttemptMember[]
  readonly nameOf: ReturnType<typeof useModelName>
  readonly now: number
  readonly cardActions: MemberCardActions
  readonly fuse: ReturnType<typeof useFuseFlow>
  readonly busy: boolean
  readonly onAddModel: ReturnType<typeof useOverviewActions>['addModel']
}) {
  return (
    <div className="flex flex-col gap-6">
      {variants.map((variant, index) => {
        const variantAttempts = attempts.filter(
          (attempt) =>
            attempt.variantLabel === variant.label || (index === 0 && !attempt.variantLabel),
        )
        return (
          <section
            key={variant.label}
            aria-label={`Prompt variant ${variant.label}`}
            className="flex flex-col gap-3"
          >
            <div className="flex items-start gap-3">
              <PromptCaption label={variant.label} prompt={variant.promptText} />
              <div className="flex-none">
                <AddModelPopover
                  disabled={busy}
                  onAdd={(selection) => onAddModel(selection, variant.label)}
                />
              </div>
            </div>
            <AttemptsGrid
              attempts={variantAttempts}
              nameOf={nameOf}
              now={now}
              actions={cardActions}
              fuse={fuse}
              showVariantBadge
            />
          </section>
        )
      })}
    </div>
  )
}

function OverviewBody({
  group,
  keepMemberId,
}: {
  readonly group: ParallelWaggleGroupSummary
  readonly keepMemberId: ParallelWaggleMemberId | undefined
}) {
  const now = useNow()
  const nameOf = useModelName()
  const navigation = useParallelWaggleNavigation()
  const fuse = useFuseFlow(group)
  const actions = useOverviewActions(group, fuse)
  const [removeOtherWorktrees, setRemoveOtherWorktrees] = useState(false)
  const attempts = attemptsOf(group)
  const fusions = fusionsOf(group)
  const variants = group.variants && group.variants.length > 1 ? group.variants : null
  const keepMember = group.members.find((member) => member.id === keepMemberId)
  const { root, cancelled: keepCancelled } = useKeepCancelFocus(keepMemberId)

  const cardActions: MemberCardActions = {
    onOpen: (member) => void navigation.openSession(String(member.sessionId)),
    onKeep: (member) => void navigation.openOverview(group.id, member.id),
    onDiff: (member) => void navigation.openDiff(String(member.sessionId)),
    onDetach: (member) => void actions.detachMember(member.id),
    onArchive: (member) => void actions.archiveMember(member.sessionId),
    projectPath: group.projectPath,
  }
  const keep =
    keepMember === undefined
      ? null
      : {
          name: nameOf(keepMember.model),
          removeOtherWorktrees,
          onRemoveOtherWorktreesChange: setRemoveOtherWorktrees,
          onCancel: () => {
            keepCancelled(keepMember.id)
            setRemoveOtherWorktrees(false)
            void navigation.openOverview(group.id)
          },
          onConfirm: () => void actions.keepMember(keepMember.id, removeOtherWorktrees),
        }

  return (
    <div ref={root} className="relative flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-230 flex-col gap-6 px-8 pt-6 pb-28">
          <div className="flex flex-col gap-2">
            <OverviewHeader
              group={group}
              busy={actions.busy}
              onAddModel={actions.addModel}
              onRename={(title) => void actions.renameGroup(title)}
              onArchive={() => void actions.archiveGroup()}
            />
            {variants || promptRepeatsTitle(group) ? null : (
              <PromptCaption prompt={group.promptText ?? group.promptExcerpt} />
            )}
          </div>
          {actions.error === null ? null : (
            <p
              role="alert"
              className="m-0 rounded-lg border border-error/25 bg-error/6 px-3 py-2 text-sm text-error-text"
            >
              {actions.error}
            </p>
          )}
          {fusions.length === 0 ? null : (
            <section aria-label="Fused result">
              <SectionTitle>Fused result</SectionTitle>
              <div className="flex flex-col gap-3">
                {fusions.map((fusion) => (
                  <FusedResultCard
                    key={fusion.id}
                    member={fusion}
                    name={nameOf(fusion.model)}
                    now={now}
                    actions={cardActions}
                    hideActions={fuse.active || keep !== null}
                  />
                ))}
              </div>
            </section>
          )}
          {variants ? (
            <VariantAttemptSections
              variants={variants}
              attempts={attempts}
              nameOf={nameOf}
              now={now}
              cardActions={cardActions}
              fuse={fuse}
              busy={actions.busy}
              onAddModel={actions.addModel}
            />
          ) : (
            <section aria-label="Attempts">
              <AttemptsGrid
                attempts={attempts}
                nameOf={nameOf}
                now={now}
                actions={cardActions}
                fuse={fuse}
                showVariantBadge={false}
              />
            </section>
          )}
        </div>
      </div>
      <OverviewBar
        hasFusion={fusions.length > 0}
        canFuse={attempts.filter(memberIsDone).length >= MIN_ATTEMPTS_PER_GROUP}
        fuse={fuse}
        totalAttempts={attempts.length}
        keep={keep}
        busy={actions.busy}
        onStartFusion={() => void actions.startFusion()}
      />
    </div>
  )
}

/**
 * The Overview of a Parallel Waggle group (ADR 0100): its meta, the Fused results, and the
 * Attempts side by side, with a floating bar to fuse them or keep one. It shows what the Host
 * publishes and sends commands to it; `keepMemberId` is the member whose Keep confirmation is open.
 */
/** A short prompt becomes the group's title, so its caption would say the same thing twice. */
function promptRepeatsTitle(group: ParallelWaggleGroupSummary) {
  const words = (text: string) => text.trim().replace(/\s+/g, ' ')
  return words(group.promptText ?? group.promptExcerpt) === words(group.title)
}

export function ParallelWaggleOverview({
  groupId,
  keepMemberId,
}: {
  readonly groupId: ParallelWaggleGroupId
  readonly keepMemberId: ParallelWaggleMemberId | undefined
}) {
  const { group, loaded } = useParallelWaggleGroup(groupId)
  if (group === undefined) return <GroupGone loaded={loaded} />
  return <OverviewBody key={group.id} group={group} keepMemberId={keepMemberId} />
}
