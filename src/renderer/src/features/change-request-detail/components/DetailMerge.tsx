import type { ChangeRequestMergeMethod } from '@shared/types/change-request'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { ChevronDown, GitMerge } from 'lucide-react'
import { useId, useState } from 'react'
import { providerName, requestNoun } from '@/features/change-request-inspector/components'
import { mergeUnavailableReason } from '@/features/change-request-inspector/model'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { DENSE_MENU_ITEM_CLASS, MENU_SECTION_LABEL_CLASS } from '@/shared/ui/menu-styles'
import type { DetailWrite } from '../hooks/use-detail-write'
import { allowsAction } from '../model/detail-actions'
import { OFF_CONTROL_CLASS } from '../model/off-control'

const METHOD_LABEL: Readonly<Record<ChangeRequestMergeMethod, string>> = {
  merge: 'Create a merge commit',
  squash: 'Squash and merge',
  rebase: 'Rebase and merge',
}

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
          {METHOD_LABEL[method]}
        </Button>
      ))}
    </>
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
}: {
  readonly page: ChangeRequestPageDetail
  readonly write: DetailWrite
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
      // No icon on a narrow detail, so the actions keep to one row.
      leftIcon={<GitMerge className="size-3.5 @max-xl/header:hidden" aria-hidden="true" />}
      onClick={() => {
        close()
        if (reason !== null || head === null) return
        void write.run({ action: 'merge', method, expectedHeadCommit: head })
      }}
    >
      {merging ? 'Merging…' : METHOD_LABEL[method]}
    </Button>
  )
  const chevron = (
    <Button
      key="options"
      variant="secondary"
      size="sm"
      radius="none"
      className="-ml-px rounded-r-md px-1.5 align-top"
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
        {offer.autoMergeOn === false && head !== null ? (
          <Button
            variant="unstyled"
            role="menuitem"
            className={DENSE_MENU_ITEM_CLASS}
            onClick={() => {
              close()
              void write.run({ action: 'enable-auto-merge', method, expectedHeadCommit: head })
            }}
          >
            Merge when checks pass
          </Button>
        ) : null}
        {offer.autoMergeOn === true ? (
          <Button
            variant="unstyled"
            role="menuitem"
            className={DENSE_MENU_ITEM_CLASS}
            onClick={() => {
              close()
              void write.run({ action: 'disable-auto-merge' })
            }}
          >
            Turn off auto-merge
          </Button>
        ) : null}
      </Popover>
    </div>
  )
}
