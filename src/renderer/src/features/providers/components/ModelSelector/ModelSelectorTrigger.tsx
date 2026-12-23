import { ChevronDown, Cpu } from 'lucide-react'
import { type RefObject, useId } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { MODE_ICON, type ModelSelectorMode } from './ModelSelectorModeRows'
import { ProviderModelIcon } from './provider-icon'
import type { FlatModel } from './types'

/** The trigger's words while no model is chosen: its one call to action, kept at every width. */
export const NO_MODEL_LABEL = 'Select model'

interface SelectedModelIconProps {
  readonly provider: FlatModel['provider']
}

function SelectedModelIcon({ provider }: SelectedModelIconProps) {
  return <ProviderModelIcon provider={provider} className="size-3.5 shrink-0" />
}

/**
 * The trigger's icon and words. Under a 20rem toolbar a chosen model shows only its icon, the
 * provider's mark or a generic one, its name kept as the accessible name; "Select model" stays.
 */
function TriggerFace({
  chosen,
  label,
  provider,
  modeId,
}: {
  readonly chosen: boolean
  readonly label: string
  readonly provider: FlatModel['provider'] | undefined
  readonly modeId: ModelSelectorMode['id'] | undefined
}) {
  const ModeIcon = modeId === undefined ? null : MODE_ICON[modeId]
  return (
    <>
      {provider ? <SelectedModelIcon provider={provider} /> : null}
      {ModeIcon ? <ModeIcon aria-hidden="true" className="size-3.5 shrink-0" /> : null}
      {!provider && !ModeIcon && chosen ? (
        <Cpu
          aria-hidden="true"
          className="hidden size-3.5 shrink-0 @max-xs/composer-toolbar:block"
        />
      ) : null}
      <span
        className={cn(
          'text-xs',
          chosen
            ? 'max-w-45 min-w-0 truncate @max-xl/composer-toolbar:max-w-20 @max-xs/composer-toolbar:sr-only'
            : 'shrink-0 whitespace-nowrap',
        )}
      >
        {label}
      </span>
    </>
  )
}

interface ModelSelectorTriggerProps {
  readonly triggerRef: RefObject<HTMLButtonElement | null>
  readonly disabled: boolean
  readonly title: string | undefined
  /** Whether the popup is open, and its role: a listbox of models, or a dialog saying why none. */
  readonly popup: { readonly open: boolean; readonly role: 'listbox' | 'dialog' }
  /**
   * The trigger's words and mark: a model's provider icon, or the icon of the Waggle mode the
   * composer is in (`modeId`) where a provider mark would stand.
   */
  readonly face: {
    readonly label: string
    readonly provider: FlatModel['provider'] | undefined
    readonly modeId?: ModelSelectorMode['id']
  }
  readonly onToggle: () => void
  readonly onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void
}

/**
 * Focusable while disabled, with `title` as its description then: why it is unavailable. Otherwise
 * its tooltip is the model's full name, which a narrow toolbar truncates. In a composer toolbar
 * under 20rem wide (inside its padding) the name would show fewer than about nine characters, down
 * to one letter and a dot in a 420px pop-out at 125%, so the trigger shows only the provider's icon
 * there; the name stays its accessible name. At 100% a 420px window is wide enough for the name. A
 * model with no provider mark to show (one the enabled list or the catalog does not know, such as
 * a Session's model read from a stale catalog) shows a generic model icon there instead, never one
 * letter of its id. With no model chosen it keeps its words, "Select model", whole at every width:
 * an icon alone would not say what to do. They do not shrink: in a toolbar under 20rem the chevron
 * goes, the thinking level gives way (it has nothing to set), and where that is not enough the
 * toolbar wraps (it showed "Sel…" at 420px and 125%, and nothing on a phone page).
 */
export function ModelSelectorTrigger({
  triggerRef,
  disabled,
  title,
  popup,
  face,
  onToggle,
  onKeyDown,
}: ModelSelectorTriggerProps) {
  const reasonId = useId()
  const describedReason = disabled && title ? title : undefined
  const { label, provider, modeId } = face
  const chosen = label !== NO_MODEL_LABEL
  return (
    <>
      <Button
        ref={triggerRef}
        variant="unstyled"
        type="button"
        onClick={() => {
          if (!disabled) onToggle()
        }}
        onKeyDown={onKeyDown}
        aria-disabled={disabled || undefined}
        aria-describedby={describedReason ? reasonId : undefined}
        title={title ?? label}
        aria-expanded={popup.open}
        aria-haspopup={popup.role}
        // "Select model" never shrinks: the toolbar wraps for it instead (`globals.css`).
        {...(chosen ? {} : { 'data-model-none': '' })}
        className={cn(
          // Shrinks with a narrow composer toolbar (a 420 px pop-out at 125%), its name truncated.
          'no-drag flex h-6.5 items-center gap-1.5 rounded-md border border-button-border px-2.5 transition-colors',
          chosen ? 'max-w-full min-w-0' : 'shrink-0',
          disabled ? 'cursor-not-allowed opacity-80' : 'hover:bg-bg-hover hover:text-text-primary',
          provider || modeId ? 'text-text-secondary' : 'text-text-muted',
        )}
      >
        <TriggerFace chosen={chosen} label={label} provider={provider} modeId={modeId} />
        {!disabled ? (
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-3 shrink-0 text-text-tertiary',
              // Its words keep the room in the narrowest toolbar.
              !chosen && '@max-xs/composer-toolbar:hidden',
            )}
          />
        ) : null}
      </Button>
      {describedReason ? (
        <span id={reasonId} className="sr-only">
          {describedReason}
        </span>
      ) : null}
    </>
  )
}
