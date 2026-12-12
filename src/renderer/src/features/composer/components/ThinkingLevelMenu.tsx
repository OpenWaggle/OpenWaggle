import { THINKING_LEVEL_LABELS } from '@shared/constants/thinking-level-labels'
import type { ThinkingLevel } from '@shared/types/settings'
import { Check, ChevronDown, Ellipsis } from 'lucide-react'
import { type AriaAttributes, useId } from 'react'
import { useSessionThinkingLevel } from '@/features/chat/hooks'
import { useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state/composer-store'
import { useSelectedModelThinkingLevel } from '@/features/providers/hooks'
import { latestAnsweringModel } from '@/features/providers/state'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { useUIStore } from '@/shell/ui-store'
import { useComposerModel } from '../hooks/useComposerModel'
import {
  useCloseThinkingMenuWhenLocked,
  useSessionSettingsLock,
} from '../hooks/useSessionSettingsLock'
import {
  getThinkingButtonLabel,
  getThinkingButtonTitle,
  hasOnlyOffThinkingLevel,
} from '../lib/thinking-level-view'

export function ThinkingLevelMenu() {
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const sessionThinking = useSessionThinkingLevel(activeSessionId)
  const settingsLock = useSessionSettingsLock(activeSessionId)
  useCloseThinkingMenuWhenLocked(settingsLock.locked)
  const thinkingMenuOpen = useComposerStore((s) => s.thinkingMenuOpen)
  const openMenu = useComposerStore((s) => s.openMenu)
  const composerModel = useComposerModel().model
  // A Session whose model is gone runs on the model that answered it last; so do its levels.
  const fallbackModel = useChatStore((s) => latestAnsweringModel(s.activeSession?.messages ?? []))
  const thinking = useSelectedModelThinkingLevel(
    composerModel ?? null,
    sessionThinking.level,
    fallbackModel,
  )
  const hasSelectedModel = Boolean(composerModel?.trim())
  const canOpenThinkingMenu =
    !settingsLock.locked &&
    thinking.capabilitiesKnown &&
    thinking.availableThinkingLevels.length > 0
  const selectedModelOnlySupportsOff =
    thinking.capabilitiesKnown && hasOnlyOffThinkingLevel(thinking.availableThinkingLevels)

  async function handleThinkingLevelChange(level: ThinkingLevel) {
    openMenu(null)
    if (level === sessionThinking.level) return
    // A refused pick is already off screen (the pending level is dropped); say why.
    await sessionThinking.setLevel(level).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      useUIStore.getState().showToast(`Could not change the thinking level: ${reason}`, 'error')
    })
  }

  const menu = (
    <Popover
      open={thinkingMenuOpen && canOpenThinkingMenu}
      onOpenChange={(open) => openMenu(open && canOpenThinkingMenu ? 'thinking' : null)}
      placement="top-start"
      className="min-w-40 p-1.5"
      role="menu"
      trigger={
        <ThinkingLevelTrigger
          open={thinkingMenuOpen}
          canOpen={canOpenThinkingMenu}
          label={getThinkingButtonLabel(
            hasSelectedModel,
            thinking.capabilitiesKnown,
            thinking.effectiveThinkingLevel,
          )}
          title={
            settingsLock.reason ??
            getThinkingButtonTitle({
              hasSelectedModel,
              capabilitiesKnown: thinking.capabilitiesKnown,
              selectedModelOnlySupportsOff,
              isAdjustedForModel: thinking.isAdjustedForModel,
              requestedThinkingLevel: thinking.requestedThinkingLevel,
              effectiveThinkingLevel: thinking.effectiveThinkingLevel,
            })
          }
          onToggle={(nextOpen) => openMenu(nextOpen ? 'thinking' : null)}
        />
      }
    >
      <ThinkingLevelOptions
        levels={thinking.availableThinkingLevels}
        effectiveThinkingLevel={thinking.effectiveThinkingLevel}
        onSelect={(level) => {
          void handleThinkingLevelChange(level)
        }}
      />
    </Popover>
  )
  // With no model it has nothing to set: in a toolbar under 36rem it gives way to "Select model",
  // which then shows whole.
  return hasSelectedModel ? menu : <div className="@max-xl/composer-toolbar:hidden">{menu}</div>
}

interface ThinkingLevelTriggerProps {
  readonly open: boolean
  readonly canOpen: boolean
  readonly label: string
  readonly title: string
  readonly onToggle: (open: boolean) => void
}

/**
 * Stays focusable while unavailable (`aria-disabled`), with the reason as its description, so a
 * keyboard user can reach why; the menu then returns focus here when the lock closes it.
 */
function ThinkingLevelTrigger({
  open,
  canOpen,
  label,
  title,
  onToggle,
}: ThinkingLevelTriggerProps) {
  const reasonId = useId()
  // Set here: Popover adds both to its trigger element, which is this component, not the button.
  const menuState: Pick<AriaAttributes, 'aria-haspopup' | 'aria-expanded'> = {
    'aria-haspopup': 'menu',
    'aria-expanded': open && canOpen,
  }
  return (
    <>
      <Button
        aria-label={`Thinking level: ${label}`}
        variant="unstyled"
        {...menuState}
        onClick={() => {
          if (canOpen) onToggle(!open)
        }}
        aria-disabled={!canOpen || undefined}
        aria-describedby={canOpen ? undefined : reasonId}
        className={cn(
          'flex h-6.5 items-center gap-1.5 rounded-md border border-button-border px-2.5 transition-colors @max-xl/composer-toolbar:size-6.5 @max-xl/composer-toolbar:justify-center @max-xl/composer-toolbar:gap-0 @max-xl/composer-toolbar:px-0',
          canOpen ? 'hover:bg-bg-hover' : 'cursor-not-allowed opacity-70',
        )}
        title={title}
      >
        <span className="text-xs text-text-secondary @max-xl/composer-toolbar:hidden">{label}</span>
        <ChevronDown
          aria-hidden="true"
          className="size-3 text-text-tertiary @max-xl/composer-toolbar:hidden"
        />
        <Ellipsis
          aria-hidden="true"
          className="hidden size-3.5 text-text-tertiary @max-xl/composer-toolbar:block"
          data-testid="composer-thinking-compact-icon"
        />
      </Button>
      {canOpen ? null : (
        <span id={reasonId} className="sr-only">
          {title}
        </span>
      )}
    </>
  )
}

interface ThinkingLevelOptionsProps {
  readonly levels: readonly ThinkingLevel[]
  readonly effectiveThinkingLevel: ThinkingLevel
  readonly onSelect: (level: ThinkingLevel) => void
}

function ThinkingLevelOptions({
  levels,
  effectiveThinkingLevel,
  onSelect,
}: ThinkingLevelOptionsProps) {
  return levels.map((level) => (
    <Button
      variant="unstyled"
      key={level}
      type="button"
      onClick={() => onSelect(level)}
      role="menuitemradio"
      aria-checked={effectiveThinkingLevel === level}
      className={cn(
        DENSE_MENU_ITEM_CLASS,
        // 40px rows with touch, as every chat menu has them: this utility outranks that base rule.
        'min-h-8 justify-between py-1 text-xs pointer-coarse:min-h-touch',
        effectiveThinkingLevel === level ? 'bg-bg-active text-text-primary' : 'text-text-secondary',
      )}
    >
      <span>{THINKING_LEVEL_LABELS[level]}</span>
      {effectiveThinkingLevel === level ? (
        <Check aria-hidden="true" className="size-3.5 text-accent" />
      ) : null}
    </Button>
  ))
}
