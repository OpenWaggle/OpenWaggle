import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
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
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { requestNoun } from './inspector-links'

/**
 * The inspector's "More actions" menu beside Merge (story 31): auto-merge, then the Pull requests
 * page's lifecycle items (ready or draft, update the branch, close or reopen, delete the branch),
 * with the same rules, capability gating and refusals, since they are the same items and the same
 * write. Nothing shows until the request's detail is read, and nothing where the request takes
 * none of them.
 */
export function ChangeRequestMoreActions({
  page,
  write,
  autoMergeStart,
}: {
  /** The request's detail as the Pull requests page reads it; null until it answers. */
  readonly page: ChangeRequestPageDetail | null
  readonly write: DetailWrite
  /**
   * Turns auto-merge on with the method chosen beside Merge, pinned to the head the inspector
   * shows, as Merge is; null while that head is unknown.
   */
  readonly autoMergeStart: ChangeRequestWrite | null
}) {
  const [open, setOpen] = useState(false)
  if (page === null) return null
  const autoMergeOn = autoMergeSwitch(page)
  const autoMerge = autoMergeOn === true || (autoMergeOn === false && autoMergeStart !== null)
  const lifecycle = hasLifecycleItems(page)
  if (!autoMerge && !lifecycle) return null
  const label = `More actions for this ${requestNoun(page.detail.repository.provider)}`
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
      <AutoMergeItem
        autoMergeOn={autoMergeOn}
        start={autoMergeStart}
        write={write}
        onClose={close}
      />
      {/* As the app's other menus divide their groups. */}
      {autoMerge && lifecycle ? <hr className="my-1 border-border-light" /> : null}
      <LifecycleItems page={page} write={write} onClose={close} />
    </Popover>
  )
}
