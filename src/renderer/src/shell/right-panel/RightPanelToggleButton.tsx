import { PanelRight, PanelRightClose } from 'lucide-react'
import { usePreferencesStore } from '@/features/settings/state'
import { cn } from '@/shared/lib/cn'
import { toggleRightPanel } from '@/shared/lib/right-panel-surfaces'
import { formatAriaShortcutBinding, formatShortcutBinding } from '@/shared/lib/shortcut-display'
import { Button } from '@/shared/ui/Button'

/** The header's single Right panel control: shows or hides the panel (ADR 0043). */
export function RightPanelToggleButton({
  open,
  disabled,
}: {
  readonly open: boolean
  readonly disabled: boolean
}) {
  const binding = usePreferencesStore(
    (state) => state.settings.shortcutBindings['rightPanel.toggle'],
  )
  const label = open ? 'Hide right panel' : 'Show right panel'
  const title = binding ? `${label} (${formatShortcutBinding(binding)})` : label
  return (
    <Button
      variant={open ? 'subtle' : 'ghost'}
      size="none"
      radius="sm"
      aria-label={label}
      aria-pressed={open}
      aria-keyshortcuts={formatAriaShortcutBinding(binding)}
      disabled={disabled}
      className={cn(
        'no-drag size-7',
        open && 'border border-border-light bg-bg-active text-text-primary',
      )}
      title={title}
      onClick={toggleRightPanel}
    >
      {open ? (
        <PanelRightClose aria-hidden="true" className="size-3.5" />
      ) : (
        <PanelRight aria-hidden="true" className="size-3.5" />
      )}
    </Button>
  )
}
