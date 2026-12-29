import type { ChangeRequestMergeMethod } from '@shared/types/change-request'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { ChevronDown, GitMerge } from 'lucide-react'
import { useId, useState } from 'react'
import { providerName, requestNoun } from '@/features/change-request-inspector/components'
import {
  MERGE_METHOD_LABEL,
  mergeUnavailableReason,
} from '@/features/change-request-inspector/model'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { DENSE_MENU_ITEM_CLASS, MENU_SECTION_LABEL_CLASS } from '@/shared/ui/menu-styles'
import type { ChangeRequestWrite } from '@shared/types/change-request-write'
import type { DetailWrite } from '../hooks/use-detail-write'
import { ACTION_HEIGHT_CLASS, type ActionFold, SHORT_MERGE_LABEL } from '../model/action-fold'
import { allowsAction } from '../model/detail-actions'
import { OFF_CONTROL_CLASS } from '../model/off-control'

/** The methods the host offers, the person may use, and the request allows, in the host's order. */
function mergeMethods(page: ChangeRequestPageDetail) {
  const { capabilities, permissions, detail } = page
  const offered = new Set(detail.merge.methods)
  const allowed = permissions === null ? null : new Set(permissions.mergeMethods)
  return capabilities.mergeMethods.filter(
    (method) => offered.has(method) && (allowed === null || allowed.has(method)),
  )
}

/**
 * Whether the header offers Merge, and with it: the head a merge is pinned to, why the host would
 * refuse it now, and which auto-merge switch the menu holds (null for neither).
 */
function mergeOffer(page: ChangeRequestPageDetail) {
  const { detail } = page
  if (detail.state === 'merged' || detail.state === 'closed') return null
  if (!allowsAction(page, 'merge')) return null
  const provider = detail.repository.provider
  const head = detail.headCommit
  const enabled = detail.autoMerge?.enabled === true
  const switchable = allowsAction(page, enabled ? 'disable-auto-merge' : 'enable-auto-merge')
  return {
    head,
    reason: mergeUnavailableReason(
      detail,
      providerName(provider, detail.url),
      requestNoun(provider),
    ),
    autoMergeOn: switchable ? enabled : null,
  }
}

/** Every label Merge can show for this request, for the row's fold; none where it is not offered. */
export function mergeLabels(page: ChangeRequestPageDetail) {
  const methods = mergeMethods(page)
  if (mergeOffer(page) === null || methods.length === 0) return []
  return [...methods.map((method) => MERGE_METHOD_LABEL[method]), 'Merging…']
}

function MethodItems({
  methods,
  chosen,
  onChoose,
}: {
  readonly methods: readonly ChangeRequestMergeMethod[]
  readonly chosen: ChangeRequestMergeMethod
  readonly onChoose: (method: ChangeRequestMergeMethod) => void
}) {
  return (
    <>
      <p className={MENU_SECTION_LABEL_CLASS}>Merge method</p>
      {methods.map((method) => (
        <Button
          key={method}
          variant="unstyled"
          role="menuitemradio"
          aria-checked={method === chosen}
          className={cn(DENSE_MENU_ITEM_CLASS, method === chosen && 'text-text-primary')}
          onClick={() => onChoose(method)}
        >
          {MERGE_METHOD_LABEL[method]}
        </Button>
      ))}
    </>
  )
}

/**
 * Whether auto-merge is on (true) or off (false) where the person can switch it, or null where the
 * request offers no merge or the host or the person's permissions do not allow the switch.
 */
export function autoMergeSwitch(page: ChangeRequestPageDetail) {
  if (mergeMethods(page).length === 0) return null
  return mergeOffer(page)?.autoMergeOn ?? null
}

/**
 * The auto-merge switch as a menu item, in the page's Merge menu and the inspector's "More
 * actions" menu: "Merge when checks pass" while it is off, pinned to the head the person sees, and
 * "Turn off auto-merge" while it is on.
 */
export function AutoMergeItem({
  autoMergeOn,
  start,
  write,
  onClose,
}: {
  readonly autoMergeOn: boolean | null
  /** The write that turns it on, pinned to the head; null while the head is unknown. */
  readonly start: ChangeRequestWrite | null
  readonly write: DetailWrite
  readonly onClose: () => void
}) {
  if (autoMergeOn === null || (!autoMergeOn && start === null)) return null
  return (
    <Button
      variant="unstyled"
      role="menuitem"
      className={DENSE_MENU_ITEM_CLASS}
      onClick={() => {
        onClose()
        void write.run(autoMergeOn || start === null ? { action: 'disable-auto-merge' } : start)
      }}
    >
      {autoMergeOn ? 'Turn off auto-merge' : 'Merge when checks pass'}
    </Button>
  )
}

/**
 * Merge, with its method and auto-merge in the menu beside it. A merge is pinned to the head the
 * person saw (`headCommit`); the desktop app asks before it merges. Off whenever the host would
 * refuse it, with the reason as its title and its description (the header's Merge row says what
 * blocks it, in other words).
 */
export function DetailMerge({
  page,
  write,
  fold,
}: {
  readonly page: ChangeRequestPageDetail
  readonly write: DetailWrite
  readonly fold: Pick<ActionFold, 'icons' | 'mergeLong' | 'mergeShort'>
}) {
  const methods = mergeMethods(page)
  const [chosen, setChosen] = useState<ChangeRequestMergeMethod | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const reasonId = useId()
  const method = chosen !== null && methods.includes(chosen) ? chosen : methods[0]
  const offer = mergeOffer(page)
  if (offer === null || method === undefined) return null
  const { head, reason } = offer
  const merging = write.running === 'merge'
  const off = reason !== null || head === null
  const close = () => setMenuOpen(false)
  const mergeButton = (
    <Button
      key="merge"
      variant="secondary"
      size="sm"
      radius="none"
      className={cn('rounded-l-md align-top', OFF_CONTROL_CLASS)}
      aria-disabled={off || write.running !== null}
      title={reason ?? undefined}
      // The title shows to a pointer only; a screen reader reads the reason as the description.
      aria-describedby={reason === null ? undefined : reasonId}
      // The full method stays its name where a narrow row shows the short one.
      aria-label={merging ? undefined : MERGE_METHOD_LABEL[method]}
      leftIcon={<GitMerge className={cn('size-3.5', fold.icons)} aria-hidden="true" />}
      onClick={() => {
        close()
        if (reason !== null || head === null) return
        void write.run({ action: 'merge', method, expectedHeadCommit: head })
      }}
    >
      {merging ? (
        'Merging…'
      ) : (
        <>
          <span className={fold.mergeLong}>{MERGE_METHOD_LABEL[method]}</span>
          <span className={fold.mergeShort}>{SHORT_MERGE_LABEL[MERGE_METHOD_LABEL[method]]}</span>
        </>
      )}
    </Button>
  )
  const chevron = (
    <Button
      key="options"
      variant="secondary"
      size="sm"
      radius="none"
      className={cn('-ml-px rounded-r-md px-1.5 align-top', ACTION_HEIGHT_CLASS)}
      aria-label="Merge options"
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onClick={() => setMenuOpen(!menuOpen)}
    >
      <ChevronDown className="size-3.5" aria-hidden="true" />
    </Button>
  )
  return (
    <div className="inline-flex shrink-0">
      {reason === null ? null : (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
      {/*
       * The menu hangs from the whole split button: its left edge under Merge's, as the app's
       * other menus open, and at least as wide as the pair, so it lines up with both of its edges.
       * The trigger is the pair, not one element, so the chevron says it opens a menu itself.
       */}
      <Popover
        open={menuOpen}
        onOpenChange={setMenuOpen}
        placement="bottom-start"
        role="menu"
        ariaLabel="Merge options"
        className="w-max min-w-full p-1"
        trigger={[mergeButton, chevron]}
      >
        <MethodItems
          methods={methods}
          chosen={method}
          onChoose={(next) => {
            setChosen(next)
            close()
          }}
        />
        <AutoMergeItem
          autoMergeOn={offer.autoMergeOn}
          start={
            head === null ? null : { action: 'enable-auto-merge', method, expectedHeadCommit: head }
          }
          write={write}
          onClose={close}
        />
      </Popover>
    </div>
  )
}
