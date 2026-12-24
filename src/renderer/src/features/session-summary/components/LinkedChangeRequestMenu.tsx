import { Ellipsis, ExternalLink, Link, PanelRight, Unlink } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS, MENU_SECTION_LABEL_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { useUIStore } from '@/shell/ui-store'
import { linkedChangeRequestReference } from '../model/linked-change-request-presentation'

function MenuItem({
  icon,
  children,
  onSelect,
}: {
  readonly icon: ReactNode
  readonly children: ReactNode
  readonly onSelect: () => void
}) {
  return (
    <Button variant="unstyled" role="menuitem" className={DENSE_MENU_ITEM_CLASS} onClick={onSelect}>
      <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </Button>
  )
}

/**
 * A linked request's other actions: the destination the row's click does not take, its address
 * on the clipboard, and Unlink. Unlink asks nothing: linking the address again brings the request
 * back, and the item says when it also ends a watch.
 */
export function LinkedChangeRequestMenu({
  request,
  alternate,
  alwaysShown,
  onUnlink,
}: {
  readonly request: LinkedChangeRequestView
  /** Shown at rest, as in the roomy rows of Linked items; else on hover, focus or touch. */
  readonly alwaysShown: boolean
  /** The other destination, or null for a plain link, which only opens on its site. */
  readonly alternate: {
    readonly label: string
    readonly inApp: boolean
    readonly open: () => void
  } | null
  readonly onUnlink: () => void
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const showToast = useUIStore((state) => state.showToast)
  const reference = linkedChangeRequestReference(request)
  const select = (action: () => void) => () => {
    setOpen(false)
    // Back to the row before acting, so the list hands focus on when an unlinked row leaves.
    trigger.current?.focus()
    action()
  }
  return (
    <Popover
      escapeClipping
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="menu"
      ariaLabel={`${reference} actions`}
      className="w-56 overflow-hidden p-1.5"
      trigger={({ isOpen, toggle }) => (
        <Button
          ref={trigger}
          variant="ghost"
          size="icon-sm"
          aria-label={`${reference} actions`}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          // A touch screen has no hover, so there the button shows at rest too.
          className={
            alwaysShown
              ? undefined
              : 'opacity-0 group-hover:opacity-100 focus:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100'
          }
          onClick={toggle}
        >
          <Ellipsis aria-hidden="true" className="size-3.5" />
        </Button>
      )}
    >
      <div className={MENU_SECTION_LABEL_CLASS}>{reference}</div>
      {alternate === null ? null : (
        <MenuItem
          icon={
            alternate.inApp ? (
              <PanelRight className="size-4" />
            ) : (
              <ExternalLink className="size-4" />
            )
          }
          onSelect={select(alternate.open)}
        >
          {alternate.label}
        </MenuItem>
      )}
      <MenuItem
        icon={<Link className="size-4" />}
        onSelect={select(() => {
          api.copyToClipboard(request.url)
          showToast(`Copied ${request.url}`, 'success')
        })}
      >
        Copy link
      </MenuItem>
      <MenuItem icon={<Unlink className="size-4" />} onSelect={select(onUnlink)}>
        {request.watched ? 'Unlink and stop watching' : 'Unlink from session'}
      </MenuItem>
    </Popover>
  )
}
