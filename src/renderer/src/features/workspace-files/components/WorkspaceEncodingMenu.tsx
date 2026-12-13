import { WORKSPACE_TEXT_ENCODINGS, type WorkspaceTextEncoding } from '@shared/types/workspace-files'
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'

export function workspaceEncodingLabel(encoding: WorkspaceTextEncoding) {
  if (encoding === 'utf-8-bom') return 'UTF-8 with BOM'
  return encoding.toUpperCase()
}

interface EncodingChoices {
  readonly onReopen: (encoding: WorkspaceTextEncoding) => void
  readonly onSave: (encoding: WorkspaceTextEncoding) => void
  /** Runs before the choice, to close the menu that holds it. */
  readonly onChosen: () => void
}

/** The two lists of encodings, as menu items. Shared by the encoding menu and the overflow menu. */
export function EncodingMenuSections({ onReopen, onSave, onChosen }: EncodingChoices) {
  const items = (action: 'reopen' | 'save') =>
    WORKSPACE_TEXT_ENCODINGS.map((entry) => (
      <Button
        key={`${action}:${entry}`}
        variant="unstyled"
        role="menuitem"
        className="flex h-7 w-full items-center rounded px-2 text-xs text-text-secondary hover:bg-bg-hover"
        onClick={() => {
          onChosen()
          if (action === 'reopen') onReopen(entry)
          else onSave(entry)
        }}
      >
        {workspaceEncodingLabel(entry)}
      </Button>
    ))
  return (
    <>
      <p className="px-2 py-1 text-xs font-medium text-text-muted">Reopen with Encoding</p>
      {items('reopen')}
      <div className="my-1 border-t border-border" />
      <p className="px-2 py-1 text-xs font-medium text-text-muted">Save with Encoding</p>
      {items('save')}
    </>
  )
}

export function EncodingTrigger({
  encoding,
  onClick,
}: {
  readonly encoding: WorkspaceTextEncoding
  readonly onClick?: () => void
}) {
  return (
    <Button
      variant="unstyled"
      className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-text-muted"
      onClick={onClick}
    >
      {workspaceEncodingLabel(encoding)} <ChevronDown className="size-3" />
    </Button>
  )
}

export function EncodingMenu({
  encoding,
  onReopen,
  onSave,
}: {
  readonly encoding: WorkspaceTextEncoding
  readonly onReopen: (encoding: WorkspaceTextEncoding) => void
  readonly onSave: (encoding: WorkspaceTextEncoding) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      escapeClipping
      role="menu"
      className="w-56 p-1"
      trigger={({ toggle }) => <EncodingTrigger encoding={encoding} onClick={toggle} />}
    >
      <EncodingMenuSections onReopen={onReopen} onSave={onSave} onChosen={() => setOpen(false)} />
    </Popover>
  )
}
