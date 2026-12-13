import { Check, MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { EncodingMenuSections } from './WorkspaceEncodingMenu'
import type { EditorToolbarActions, EditorToolbarState } from './workspace-toolbar-types'

const MENU_ITEM_CLASS =
  'flex h-7 w-full items-center gap-2 rounded px-2 text-xs text-text-secondary hover:bg-bg-hover'

/** The recovery actions of the current save state, by the label they carry. */
export function recoveryActions(
  state: Pick<EditorToolbarState, 'status'>,
  actions: EditorToolbarActions,
) {
  if (state.status === 'conflict') {
    return [
      { label: 'Compare', run: actions.onCompare },
      { label: 'Keep Draft', run: actions.onRestoreDraft },
      { label: 'Use Disk', run: actions.onReload },
    ]
  }
  if (state.status === 'error') return [{ label: 'Retry', run: actions.onRetry }]
  return []
}

function OverflowItems({
  overflowed,
  state,
  actions,
  onChosen,
}: {
  readonly overflowed: readonly string[]
  readonly state: EditorToolbarState
  readonly actions: EditorToolbarActions
  readonly onChosen: () => void
}) {
  const choose = (run: () => void) => () => {
    onChosen()
    run()
  }
  return (
    <>
      {overflowed.includes('recovery')
        ? recoveryActions(state, actions).map((action) => (
            <Button
              key={action.label}
              variant="unstyled"
              role="menuitem"
              className={MENU_ITEM_CLASS}
              onClick={choose(action.run)}
            >
              {action.label}
            </Button>
          ))
        : null}
      {overflowed.includes('preview') ? (
        <Button
          variant="unstyled"
          role="menuitem"
          className={MENU_ITEM_CLASS}
          onClick={choose(actions.onTogglePreview)}
        >
          {state.preview ? 'Edit' : 'Preview'}
        </Button>
      ) : null}
      {overflowed.includes('wrap') ? (
        <Button
          variant="unstyled"
          role="menuitemcheckbox"
          aria-checked={state.wordWrap}
          className={MENU_ITEM_CLASS}
          onClick={choose(actions.onToggleWrap)}
        >
          Word wrap
          {state.wordWrap ? <Check className="ml-auto size-3" /> : null}
        </Button>
      ) : null}
      {overflowed.includes('encoding') ? (
        <>
          {overflowed.length > 1 ? <div className="my-1 border-t border-border" /> : null}
          <EncodingMenuSections
            onReopen={actions.onReopenEncoding}
            onSave={actions.onSaveEncoding}
            onChosen={onChosen}
          />
        </>
      ) : null}
    </>
  )
}

/**
 * The "…" button of the editor toolbar: it holds the controls the toolbar has no room for. The
 * save status gives way before any control, so when a conflict or a failed save has its recovery
 * actions in here, the button carries the error colour and says why in its name.
 */
export function WorkspaceToolbarOverflowMenu({
  overflowed,
  state,
  actions,
}: {
  readonly overflowed: readonly string[]
  readonly state: EditorToolbarState
  readonly actions: EditorToolbarActions
}) {
  const [open, setOpen] = useState(false)
  const needsAttention = overflowed.includes('recovery')
  const name = needsAttention
    ? `More editor actions: ${state.status === 'conflict' ? 'file changed on disk' : 'save failed'}`
    : 'More editor actions'
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      escapeClipping
      role="menu"
      className="w-56 p-1"
      trigger={({ toggle }) => (
        <Button
          variant="ghost"
          size="icon-sm"
          className={needsAttention ? 'text-error' : undefined}
          title={name}
          aria-label={name}
          onClick={toggle}
        >
          <MoreHorizontal className="size-3.5" />
        </Button>
      )}
    >
      <OverflowItems
        overflowed={overflowed}
        state={state}
        actions={actions}
        onChosen={() => setOpen(false)}
      />
    </Popover>
  )
}
