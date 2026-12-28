import type { ChangeRequestWrite } from '@shared/types/change-request-write'
import { Ellipsis } from 'lucide-react'
import { useState } from 'react'
import {
  AutoMergeItem,
  autoMergeSwitch,
  hasLifecycleItems,
  LifecycleItems,
} from '@/features/change-request-detail/components'
import type { DetailWrite } from '@/features/change-request-detail/hooks'
import { useChangeRequestDetail } from '@/queries/change-request-page-sections'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import type { InspectorUnlink } from './use-inspector-unlink'

function Separator() {
  return <hr className="my-1 border-border-light" />
}

function UnlinkItem({
  unlink,
  onClose,
}: {
  readonly unlink: InspectorUnlink
  readonly onClose: () => void
}) {
  return (
    <Button
      variant="unstyled"
      role="menuitem"
      aria-disabled={unlink.pending}
      aria-busy={unlink.pending ? true : undefined}
      className={DENSE_MENU_ITEM_CLASS}
      onClick={() => {
        onClose()
        unlink.run()
      }}
    >
      {unlink.label}
    </Button>
  )
}

/** The request as the Pull requests page reads it, and which of the menu's groups it takes. */
function useMenuGroups(url: string, autoMergeStart: ChangeRequestWrite | null) {
  const detail = useChangeRequestDetail(url).outcome
  const page = detail?.ok === true ? detail.value : null
  const autoMergeOn = page === null ? null : autoMergeSwitch(page)
  return {
    page,
    autoMergeOn,
    autoMerge: autoMergeOn === true || (autoMergeOn === false && autoMergeStart !== null),
    lifecycle: page !== null && hasLifecycleItems(page),
  }
}

interface MoreActionsProps {
  readonly url: string
  readonly write: DetailWrite
  /**
   * Turns auto-merge on with the method chosen beside Merge, pinned to the head the inspector
   * shows, as Merge is; null while that head is unknown.
   */
  readonly autoMergeStart: ChangeRequestWrite | null
  readonly unlink: InspectorUnlink | null
  /** What the host calls the request: pull request, merge request. */
  readonly noun: string
}

/** The menu's groups, each divided from the next as the app's other menus divide theirs. */
function MenuItems({
  props,
  groups,
  onClose,
}: {
  readonly props: MoreActionsProps
  readonly groups: ReturnType<typeof useMenuGroups>
  readonly onClose: () => void
}) {
  const { write, autoMergeStart, unlink } = props
  const { page, autoMerge, lifecycle } = groups
  return (
    <>
      <AutoMergeItem
        autoMergeOn={groups.autoMergeOn}
        start={autoMergeStart}
        write={write}
        onClose={onClose}
      />
      {autoMerge && lifecycle ? <Separator /> : null}
      {page === null ? null : <LifecycleItems page={page} write={write} onClose={onClose} />}
      {unlink !== null && (autoMerge || lifecycle) ? <Separator /> : null}
      {unlink === null ? null : <UnlinkItem unlink={unlink} onClose={onClose} />}
    </>
  )
}

/**
 * The inspector's "More actions" menu beside Merge (story 31): auto-merge, then the Pull requests
 * page's lifecycle items (ready or draft, update the branch, close or reopen, delete the branch),
 * with the same rules, capability gating and refusals, since they are the same items and the same
 * write, and last "Unlink from session" where the Session links the request. Until the request's
 * detail is read only Unlink shows, and nothing shows where none of them applies.
 */
export function ChangeRequestMoreActions(props: MoreActionsProps) {
  const [open, setOpen] = useState(false)
  const groups = useMenuGroups(props.url, props.autoMergeStart)
  if (!groups.autoMerge && !groups.lifecycle && props.unlink === null) return null
  const label = `More actions for this ${props.noun}`
  const close = () => setOpen(false)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="menu"
      // The Overview scrolls, so the menu draws in the top layer rather than inside it.
      escapeClipping
      ariaLabel={label}
      className="w-max min-w-48 max-w-72 p-1"
      trigger={
        <Button
          variant="secondary"
          className="h-full px-2"
          aria-label={label}
          title={label}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Ellipsis className="size-3.5" aria-hidden="true" />
        </Button>
      }
    >
      <MenuItems props={props} groups={groups} onClose={close} />
    </Popover>
  )
}
