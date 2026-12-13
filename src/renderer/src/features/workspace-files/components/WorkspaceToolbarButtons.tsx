import { Check, Code2, Eye, Pencil, RotateCcw, Save, WrapText } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { recoveryActions } from './WorkspaceToolbarOverflowMenu'
import type { EditorToolbarActions, EditorToolbarState } from './workspace-toolbar-types'

const RECOVERY_ICONS = {
  'Use Disk': <RotateCcw className="size-3" />,
  Retry: <Save className="size-3" />,
}

export function SaveRecoveryActions({
  state,
  actions,
}: {
  readonly state: EditorToolbarState
  readonly actions: EditorToolbarActions
}) {
  return recoveryActions(state, actions).map((action) => (
    <Button
      key={action.label}
      variant="ghost"
      size="xs"
      className="whitespace-nowrap"
      onClick={action.run}
      leftIcon={
        action.label === 'Use Disk' || action.label === 'Retry'
          ? RECOVERY_ICONS[action.label]
          : undefined
      }
    >
      {action.label}
    </Button>
  ))
}

export function PreviewToggleButton({
  preview,
  onToggle,
}: {
  readonly preview: boolean
  readonly onToggle: () => void
}) {
  return (
    <Button
      variant="ghost"
      size="xs"
      className="whitespace-nowrap"
      onClick={onToggle}
      leftIcon={preview ? <Code2 className="size-3" /> : <Eye className="size-3" />}
    >
      {preview ? 'Edit' : 'Preview'}
    </Button>
  )
}

export function EditToggleButton({
  focusedEdit,
  compact,
  actions,
}: {
  readonly focusedEdit: boolean
  readonly compact: boolean
  readonly actions: EditorToolbarActions
}) {
  const label = focusedEdit ? 'Done' : 'Edit'
  return (
    <Button
      variant={focusedEdit ? 'ghost' : 'accent'}
      size={compact ? 'icon-sm' : 'xs'}
      className="whitespace-nowrap"
      title={compact ? label : undefined}
      aria-label={compact ? label : undefined}
      onClick={focusedEdit ? actions.onFinishEdit : actions.onBeginEdit}
    >
      {focusedEdit ? <Check className="size-3" /> : <Pencil className="size-3" />}
      {compact ? null : label}
    </Button>
  )
}

export function WordWrapButton({
  wordWrap,
  onToggle,
}: {
  readonly wordWrap: boolean
  readonly onToggle: () => void
}) {
  return (
    <Button
      variant={wordWrap ? 'accent' : 'ghost'}
      size="icon-sm"
      title="Toggle word wrap"
      aria-label="Toggle word wrap"
      onClick={onToggle}
    >
      <WrapText className="size-3.5" />
    </Button>
  )
}
