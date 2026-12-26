import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { Eye, FileDiff, LoaderCircle, SquareArrowOutUpRight, SquarePen } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { useChangeRequestWorkOn } from '../hooks/use-change-request-work-on'
import { useWatchToggle, type WatchTogglePending } from '../hooks/use-watch-toggle'
import { ACTION_HEIGHT_CLASS, type ActionFold } from '../model/action-fold'
import { NOT_A_PROJECT_EXPLANATION } from '../model/detail-words'
import { OFF_CONTROL_CLASS } from '../model/off-control'
import { changesTitle, isClosed, workOnTitle } from './detail-work-on-words'

/*
 * "Work on this" (story 44) and the Session that already works on the request: "Open Session"
 * first when one links it, with "Open in Changes" and "Work on this" as the other ways in, and the
 * watch of that Session (Change request watch). The refusals read as what to do, under the
 * actions. Each part gives way as the row narrows (`action-fold.ts`); what moves into the ⋯ menu
 * is drawn there by `DetailFoldedItems`.
 */

/** The page's one filled action, as the mock-up draws it, at the secondary buttons' size. */
const ACCENT_FILL =
  'inline-flex items-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-2.5 py-1.5 text-xs font-medium text-on-accent hover:brightness-110'

export type WorkOn = ReturnType<typeof useChangeRequestWorkOn>

/** What the row's parts share: the request, Work on this, the fold, and the sentence under it. */
export interface WorkOnParts {
  readonly page: ChangeRequestPageDetail
  readonly work: WorkOn
  readonly fold: ActionFold
  /** A refusal to show under the actions, or null to clear it. */
  readonly onNotice: (message: string | null) => void
  /** Why an action is off, to show under the actions as a plain note. */
  readonly onExplain: (message: string) => void
  /** The elements that say why Work on this and Watch are off, for the row's buttons and their
   * menu items alike: an item stands for a button the fold hides. */
  readonly reasonIds: { readonly workOn: string; readonly watch: string }
  /** The watch's start or stop on its way, kept here so it outlives the ⋯ menu's item. */
  readonly watchPending: WatchTogglePending
  /** The head's checks list as the detail reads it, which says whether a watch would end at once. */
  readonly headChecks: ChangeRequestChecks | null
}

function WatchButton({
  session,
  parts,
}: {
  readonly session: ChangeRequestLinkedSession
  readonly parts: WorkOnParts
}) {
  const watch = useWatchToggle(session, parts.page, parts)
  return (
    <>
      {watch.off ? (
        <span id={parts.reasonIds.watch} className="sr-only">
          {watch.title}
        </span>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        aria-pressed={session.watching}
        aria-busy={watch.pending ? true : undefined}
        // Off and still pressable, as Work on this is: a press says why under the actions.
        aria-disabled={watch.off}
        aria-describedby={watch.off ? parts.reasonIds.watch : undefined}
        aria-label={watch.label}
        title={watch.title}
        className={cn(
          ACTION_HEIGHT_CLASS,
          OFF_CONTROL_CLASS,
          // As variants, so they beat the secondary Button's own border and text colours.
          'aria-pressed:border-accent/40 aria-pressed:text-accent aria-pressed:hover:text-accent',
          parts.fold.toMenu,
        )}
        leftIcon={
          watch.pending ? (
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Eye className="size-3.5" aria-hidden="true" />
          )
        }
        onClick={() => void watch.toggle()}
      >
        <span className={parts.fold.watchLabel}>{watch.label}</span>
      </Button>
    </>
  )
}

/** Work on this: filled where it is the row's first button, plain and off outside every project. */
function WorkOnButton({
  parts,
  linked,
}: {
  readonly parts: WorkOnParts
  readonly linked: boolean
}) {
  const reasonId = parts.reasonIds.workOn
  const { page, work, fold } = parts
  const notProject = page.projectPath === null
  const filled = !linked && !notProject
  return (
    <>
      {notProject ? (
        <span id={reasonId} className="sr-only">
          {NOT_A_PROJECT_EXPLANATION}
        </span>
      ) : null}
      <Button
        variant={filled ? 'unstyled' : 'secondary'}
        className={cn(filled ? ACCENT_FILL : OFF_CONTROL_CLASS, linked && fold.linkedToMenu)}
        aria-disabled={notProject || work.pending}
        aria-busy={work.pending ? true : undefined}
        // The title shows to a pointer; the description is read with the button, and pressing it
        // says the reason under the actions, where a keyboard reaches it too.
        aria-describedby={notProject ? reasonId : undefined}
        title={workOnTitle(page)}
        leftIcon={<SquarePen className={cn('size-3.5', fold.icons)} aria-hidden="true" />}
        onClick={() => {
          if (notProject) parts.onExplain(NOT_A_PROJECT_EXPLANATION)
          else void work.start()
        }}
      >
        {work.pending ? 'Starting…' : 'Work on this'}
      </Button>
    </>
  )
}

export function DetailWorkOn({ parts }: { readonly parts: WorkOnParts }) {
  const { page, work, fold } = parts
  const session = work.session
  // A merged or closed request cannot be worked on: the Host refuses it.
  if (session === null) return isClosed(page) ? null : <WorkOnButton parts={parts} linked={false} />
  return (
    <>
      <Button
        variant="unstyled"
        className={ACCENT_FILL}
        title={`Open “${session.title}”`}
        leftIcon={
          <SquareArrowOutUpRight className={cn('size-3.5', fold.icons)} aria-hidden="true" />
        }
        onClick={() => work.open(session.sessionId)}
      >
        Open Session
      </Button>
      {work.onBranch ? (
        <Button
          variant="secondary"
          size="sm"
          className={fold.linkedToMenu}
          title={changesTitle(page, session)}
          leftIcon={<FileDiff className={cn('size-3.5', fold.icons)} aria-hidden="true" />}
          onClick={() => work.open(session.sessionId, 'diff')}
        >
          Open in Changes
        </Button>
      ) : null}
      {isClosed(page) ? null : <WorkOnButton parts={parts} linked />}
      <WatchButton session={session} parts={parts} />
    </>
  )
}
