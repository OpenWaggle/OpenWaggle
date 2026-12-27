import type {
  ParallelWaggleAttemptMember,
  ParallelWaggleFusionMember,
  ParallelWaggleMember,
} from '@shared/types/parallel-waggle'
import { Archive, Check, FileDiff, MessageSquare, Unlink } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { MemberCardCopy, MemberCardHead, MemberCardStats } from './MemberCardParts'

/** What a card's buttons do; the Overview wires them to commands and navigation. */
export interface MemberCardActions {
  readonly onOpen: (member: ParallelWaggleMember) => void
  readonly onKeep: (member: ParallelWaggleMember) => void
  readonly onDiff: (member: ParallelWaggleMember) => void
  readonly onDetach: (member: ParallelWaggleMember) => void
  readonly onArchive: (member: ParallelWaggleMember) => void
  /** The group's project folder, where a failed card reads its Session's setup. */
  readonly projectPath: string | null
}

/** Selection mode of the Attempt cards: each toggles, and one that has not finished cannot. */
export interface AttemptSelection {
  readonly checked: boolean
  readonly selectable: boolean
  readonly onToggle: () => void
}

const CARD_CLASS = 'flex min-w-0 flex-col gap-3 rounded-xl border p-4 text-left transition-colors'

function PrimaryActions({
  member,
  actions,
  openLabel,
}: {
  readonly member: ParallelWaggleMember
  readonly actions: MemberCardActions
  readonly openLabel: string
}) {
  return (
    <>
      <Button
        variant={openLabel === 'Open & continue' ? 'primary' : 'secondary'}
        size="xs"
        leftIcon={<MessageSquare aria-hidden="true" className="size-3.5" />}
        onClick={() => actions.onOpen(member)}
      >
        {openLabel}
      </Button>
      <Button
        variant="secondary"
        size="xs"
        leftIcon={<Check aria-hidden="true" className="size-3.5" />}
        data-keep-member={member.id}
        aria-description="Archives every other session in the group. This one becomes an ordinary session again."
        onClick={() => actions.onKeep(member)}
      >
        Keep
      </Button>
      <Button
        variant="ghost"
        size="xs"
        leftIcon={<FileDiff aria-hidden="true" className="size-3.5" />}
        onClick={() => actions.onDiff(member)}
      >
        Diff
      </Button>
    </>
  )
}

/** The Fused result: the Fusion's Session, which opens to carry on in. */
export function FusedResultCard({
  member,
  name,
  now,
  actions,
  hideActions,
}: {
  readonly member: ParallelWaggleFusionMember
  readonly name: string
  readonly now: number
  readonly actions: MemberCardActions
  /** Selection mode shows no card actions: the bar is the only thing to do. */
  readonly hideActions: boolean
}) {
  return (
    <article
      data-qa="parallel-waggle-fused-card"
      aria-label={`Fused result by ${name}`}
      className={cn(CARD_CLASS, 'border-accent/40 bg-bg-secondary')}
    >
      <MemberCardHead member={member} name={name} />
      <MemberCardCopy member={member} projectPath={actions.projectPath} />
      <MemberCardStats member={member} now={now} />
      {hideActions ? null : (
        <div className="flex flex-wrap items-center gap-1.5">
          <PrimaryActions member={member} actions={actions} openLabel="Open & continue" />
        </div>
      )}
    </article>
  )
}

/** The box that shows an Attempt in or out of the fusion; the card itself is the control. */
function SelectionBox({ checked }: { readonly checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'ml-auto grid size-4 flex-none place-items-center rounded border',
        checked ? 'border-accent-fill bg-accent-fill text-on-accent' : 'border-border bg-bg',
      )}
    >
      {checked ? <Check className="size-3" /> : null}
    </span>
  )
}

/** One Attempt: its provider and model, status, reply excerpt, changes, time and cost. */
export function AttemptCard({
  member,
  name,
  now,
  actions,
  selection,
  showVariantBadge = false,
}: {
  readonly member: ParallelWaggleAttemptMember
  readonly name: string
  readonly now: number
  readonly actions: MemberCardActions
  /** Set while the Overview is choosing what to fuse. */
  readonly selection: AttemptSelection | null
  readonly showVariantBadge?: boolean
}) {
  if (selection !== null) {
    return (
      <Button
        variant="unstyled"
        aria-pressed={selection.checked}
        aria-label={`Include ${name} in the fusion`}
        disabled={!selection.selectable}
        data-qa="parallel-waggle-attempt-card"
        onClick={selection.onToggle}
        className={cn(
          CARD_CLASS,
          'items-stretch',
          selection.checked
            ? 'border-accent/60 bg-bg-secondary'
            : 'border-border-light bg-bg-secondary opacity-70 hover:opacity-100',
        )}
      >
        <MemberCardHead
          member={member}
          name={name}
          showVariantBadge={showVariantBadge}
          trailing={<SelectionBox checked={selection.checked} />}
        />
        <MemberCardCopy member={member} projectPath={actions.projectPath} />
        <MemberCardStats member={member} now={now} />
      </Button>
    )
  }
  return (
    <article
      data-qa="parallel-waggle-attempt-card"
      className={cn(CARD_CLASS, 'border-border-light bg-bg-secondary')}
    >
      <MemberCardHead member={member} name={name} showVariantBadge={showVariantBadge} />
      <MemberCardCopy member={member} projectPath={actions.projectPath} />
      <MemberCardStats member={member} now={now} />
      <div className="mt-auto flex flex-wrap items-center gap-1.5">
        <PrimaryActions member={member} actions={actions} openLabel="Open" />
        <span className="ml-auto flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Detach ${name} as a standalone session`}
            title="Detach as standalone session"
            aria-description="Takes this attempt out of the group and keeps it as its own session."
            onClick={() => actions.onDetach(member)}
          >
            <Unlink aria-hidden="true" className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Archive ${name}`}
            title="Archive attempt"
            aria-description="Archives this attempt only. The others stay in the group."
            onClick={() => actions.onArchive(member)}
          >
            <Archive aria-hidden="true" className="size-3.5" />
          </Button>
        </span>
      </div>
    </article>
  )
}
