import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { ChangeRequestWrite } from '@shared/types/change-request-write'
import { Ellipsis } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { requestNoun } from '@/features/change-request-inspector/components'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import type { DetailWrite } from '../hooks/use-detail-write'
import { ACTION_HEIGHT_CLASS, type ActionFold } from '../model/action-fold'
import { allowsAction } from '../model/detail-actions'
import { offersSessionLink, SessionLinkPicker } from './SessionLinkPicker'

interface LifecycleItem {
  readonly label: string
  readonly write: ChangeRequestWrite
  readonly danger?: boolean
}

/** Ready or draft, and updating the branch: the writes of a request still open. */
function openItems(page: ChangeRequestPageDetail) {
  const { detail, capabilities } = page
  const items: LifecycleItem[] = []
  if (detail.state === 'draft' && allowsAction(page, 'ready')) {
    items.push({ label: 'Mark ready for review', write: { action: 'ready' } })
  }
  if (detail.state === 'open' && allowsAction(page, 'draft')) {
    items.push({ label: 'Convert to draft', write: { action: 'draft' } })
  }
  if (detail.behindBase === true && allowsAction(page, 'update-branch')) {
    for (const method of capabilities.updateBranchMethods) {
      items.push({
        label: method === 'rebase' ? 'Update branch by rebase' : 'Update branch with a merge',
        write: { action: 'update-branch', method },
      })
    }
  }
  return items
}

/** The lifecycle writes this request can take now, in the order a person reaches for them. */
function lifecycleItems(page: ChangeRequestPageDetail) {
  const { detail } = page
  const noun = requestNoun(detail.repository.provider)
  const open = detail.state === 'open' || detail.state === 'draft'
  const items: LifecycleItem[] = open ? openItems(page) : []
  if (open && allowsAction(page, 'close')) {
    items.push({ label: `Close ${noun}`, write: { action: 'close' }, danger: true })
  }
  if (detail.state === 'closed' && allowsAction(page, 'reopen')) {
    items.push({ label: `Reopen ${noun}`, write: { action: 'reopen' } })
  }
  if (!open && allowsAction(page, 'delete-branch')) {
    items.push({ label: 'Delete branch', write: { action: 'delete-branch' }, danger: true })
  }
  return items
}

/** Whether the request has lifecycle writes to offer now. */
export function hasLifecycleItems(page: ChangeRequestPageDetail) {
  return lifecycleItems(page).length > 0
}

/** Whether the ⋯ menu has items of its own, so its button shows at every width. */
export function hasMenuItems(page: ChangeRequestPageDetail) {
  return hasLifecycleItems(page) || offersSessionLink(page.projectPath)
}

/** "Link to session…", which opens the picker of the project's Sessions as the menu closes. */
function LinkToSessionItem({ onChoose }: { readonly onChoose: () => void }) {
  return (
    <Button
      variant="unstyled"
      role="menuitem"
      aria-haspopup="dialog"
      className={DENSE_MENU_ITEM_CLASS}
      onClick={onChoose}
    >
      Link to session…
    </Button>
  )
}

/**
 * The lifecycle writes as menu items, for the page's ⋯ menu and the inspector's "More actions"
 * menu alike. A chosen item closes its menu before it writes; while a write runs, every item is
 * off. Close and Delete branch are confirmed by the desktop app, starting on Cancel.
 */
export function LifecycleItems({
  page,
  write,
  onClose,
}: {
  readonly page: ChangeRequestPageDetail
  readonly write: DetailWrite
  readonly onClose: () => void
}) {
  return lifecycleItems(page).map((item) => (
    <Button
      key={item.label}
      variant="unstyled"
      role="menuitem"
      aria-disabled={write.running !== null}
      className={cn(DENSE_MENU_ITEM_CLASS, item.danger === true && 'text-error-text')}
      onClick={() => {
        onClose()
        void write.run(item.write)
      }}
    >
      {item.label}
    </Button>
  ))
}

/**
 * The request's lifecycle (story 31): ready or draft, update branch, close or reopen, delete the
 * branch. Each item shows only where the host and the person's permissions allow it; closing and
 * deleting the branch are confirmed by the desktop app, starting on Cancel. Before them, where the
 * repository is a project here, "Link to session…" (story 21) opens the picker of the project's
 * Sessions from the menu's button. On a narrow row the
 * buttons that gave way come first (`folded`), each shown only while its button is not, and the
 * menu's button shows once one of them is there (`fold`).
 */
export function DetailLifecycleMenu({
  page,
  write,
  fold,
  folded,
}: {
  readonly page: ChangeRequestPageDetail
  readonly write: DetailWrite
  readonly fold: Pick<ActionFold, 'hasMenu' | 'menu' | 'movesToMenu' | 'separator'>
  readonly folded: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const label = `More actions for this ${requestNoun(page.detail.repository.provider)}`
  const close = () => setOpen(false)
  const projectPath = page.projectPath
  const lifecycle = hasLifecycleItems(page)
  if (!fold.hasMenu) return null
  const menu = (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="menu"
      // An action menu: it opens on its first item, not on a Watch that is on.
      focusChecked={false}
      ariaLabel={label}
      className="w-max min-w-56 p-1"
      trigger={
        <Button
          variant="secondary"
          size="sm"
          className={cn('px-1.5', ACTION_HEIGHT_CLASS, fold.menu)}
          aria-label={label}
          title={label}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Ellipsis className="size-3.5" aria-hidden="true" />
        </Button>
      }
    >
      {folded(close)}
      {/* As the app's other menus divide their groups. */}
      {fold.movesToMenu ? <hr className={cn('my-1 border-border-light', fold.separator)} /> : null}
      {projectPath === null ? null : (
        <LinkToSessionItem
          onChoose={() => {
            close()
            setPicking(true)
          }}
        />
      )}
      {projectPath !== null && lifecycle ? <hr className="my-1 border-border-light" /> : null}
      <LifecycleItems page={page} write={write} onClose={close} />
    </Popover>
  )
  if (projectPath === null) return menu
  return (
    <SessionLinkPicker
      url={page.detail.url}
      projectPath={projectPath}
      open={picking}
      onOpenChange={setPicking}
    >
      {menu}
    </SessionLinkPicker>
  )
}
