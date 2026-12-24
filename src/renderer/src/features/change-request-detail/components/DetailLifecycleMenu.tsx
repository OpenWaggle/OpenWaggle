import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { ChangeRequestWrite } from '@shared/types/change-request-write'
import { Ellipsis } from 'lucide-react'
import { useState } from 'react'
import { requestNoun } from '@/features/change-request-inspector/components'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import type { DetailWrite } from '../hooks/use-detail-write'
import { allowsAction } from '../model/detail-actions'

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

/**
 * The request's lifecycle (story 31): ready or draft, update branch, close or reopen, delete the
 * branch. Each item shows only where the host and the person's permissions allow it; closing and
 * deleting the branch are confirmed by the desktop app, starting on Cancel.
 */
export function DetailLifecycleMenu({
  page,
  write,
}: {
  readonly page: ChangeRequestPageDetail
  readonly write: DetailWrite
}) {
  const [open, setOpen] = useState(false)
  const items = lifecycleItems(page)
  if (items.length === 0) return null
  const label = `More actions for this ${requestNoun(page.detail.repository.provider)}`
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="menu"
      ariaLabel={label}
      className="min-w-56 p-1"
      trigger={
        <Button
          variant="secondary"
          size="sm"
          className="px-1.5"
          aria-label={label}
          title={label}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Ellipsis className="size-3.5" aria-hidden="true" />
        </Button>
      }
    >
      {items.map((item) => (
        <Button
          key={item.label}
          variant="unstyled"
          role="menuitem"
          aria-disabled={write.running !== null}
          className={cn(DENSE_MENU_ITEM_CLASS, item.danger === true && 'text-error-text')}
          onClick={() => {
            setOpen(false)
            void write.run(item.write)
          }}
        >
          {item.label}
        </Button>
      ))}
    </Popover>
  )
}
