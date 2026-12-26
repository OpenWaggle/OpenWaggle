import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { Check, LoaderCircle } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import { useWatchToggle } from '../hooks/use-watch-toggle'
import { NOT_A_PROJECT_EXPLANATION } from '../model/detail-words'
import { changesTitle, isClosed, workOnTitle } from './detail-work-on-words'
import type { WorkOnParts } from './DetailWorkOn'

/*
 * The row's buttons that moved into the ⋯ menu on a narrow row (`action-fold.ts`): each item is
 * shown only where its button is not, so every action stays one click and one tab stop away, by
 * the same name. A chosen item closes the menu before it acts.
 */

/** An item that is off and still a stop for the keys: `useMenuKeyboard` skips an aria-disabled
 * one, and a press is how a keyboard hears why it is off. */
const OFF_ITEM_CLASS = 'text-text-tertiary hover:text-text-tertiary'

interface FoldedProps {
  readonly parts: WorkOnParts
  /** Opens the request on its host, as the row's button does. */
  readonly host: { readonly label: string; readonly open: () => void }
  readonly onClose: () => void
}

function WatchItem({
  session,
  parts,
  onClose,
}: {
  readonly session: ChangeRequestLinkedSession
  readonly parts: WorkOnParts
  readonly onClose: () => void
}) {
  const watch = useWatchToggle(session, parts.page, parts)
  return (
    <Button
      variant="unstyled"
      role="menuitemcheckbox"
      aria-checked={session.watching}
      aria-disabled={watch.pending}
      aria-busy={watch.pending ? true : undefined}
      // Off, it stays a stop for the keys (an aria-disabled item is skipped), reads as off, and a
      // press says why under the actions. The reason is the row's, whose button this item stands for.
      aria-describedby={watch.off ? parts.reasonIds.watch : undefined}
      title={watch.title}
      className={cn(DENSE_MENU_ITEM_CLASS, watch.off && OFF_ITEM_CLASS, parts.fold.inMenu)}
      rightIcon={
        watch.pending ? (
          <LoaderCircle aria-hidden="true" className="ml-auto size-3.5 animate-spin" />
        ) : (
          <Check
            aria-hidden="true"
            className={cn('ml-auto size-3.5 text-accent', !session.watching && 'invisible')}
          />
        )
      }
      onClick={() => {
        onClose()
        void watch.toggle()
      }}
    >
      {/* The row's button's name, Watching while it is on. */}
      {watch.label}
    </Button>
  )
}

/** Open in Changes and Work on this, where a Session links the request. */
function LinkedItems({
  session,
  parts,
  onClose,
}: {
  readonly session: ChangeRequestLinkedSession
  readonly parts: WorkOnParts
  readonly onClose: () => void
}) {
  const { page, work, fold } = parts
  const notProject = page.projectPath === null
  const itemClass = cn(DENSE_MENU_ITEM_CLASS, fold.linkedInMenu)
  const workOnClass = cn(itemClass, notProject && OFF_ITEM_CLASS)
  return (
    <>
      {work.onBranch ? (
        <Button
          variant="unstyled"
          role="menuitem"
          title={changesTitle(page, session)}
          className={itemClass}
          onClick={() => {
            onClose()
            work.open(session.sessionId, 'diff')
          }}
        >
          Open in Changes
        </Button>
      ) : null}
      {isClosed(page) ? null : (
        <Button
          variant="unstyled"
          role="menuitem"
          // Off outside every project and still a stop for the keys, as the row's button is: the
          // reason is the row's, and a press says it under the actions.
          aria-disabled={work.pending}
          aria-describedby={notProject ? parts.reasonIds.workOn : undefined}
          title={workOnTitle(page)}
          className={workOnClass}
          onClick={() => {
            onClose()
            if (notProject) parts.onExplain(NOT_A_PROJECT_EXPLANATION)
            else void work.start()
          }}
        >
          {work.pending ? 'Starting…' : 'Work on this'}
        </Button>
      )}
    </>
  )
}

export function DetailFoldedItems({ parts, host, onClose }: FoldedProps) {
  const { fold, work } = parts
  const session = work.session
  // A row that fits at every width moves nothing in, so the menu holds only its own items.
  if (!fold.movesToMenu) return null
  return (
    <>
      {session !== null && fold.linkedMovesToMenu ? (
        <LinkedItems session={session} parts={parts} onClose={onClose} />
      ) : null}
      {session === null ? null : <WatchItem session={session} parts={parts} onClose={onClose} />}
      <Button
        variant="unstyled"
        role="menuitem"
        className={cn(DENSE_MENU_ITEM_CLASS, parts.fold.inMenu)}
        onClick={() => {
          onClose()
          host.open()
        }}
      >
        {host.label}
      </Button>
    </>
  )
}
