import type { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { Settings } from '@shared/types/settings'
import { useRef, useState } from 'react'
import { useClickOutside } from '@/shared/hooks/useClickOutside'
import { useKeepPanelInsideWindow } from '@/shared/hooks/useKeepPanelInsideWindow'
import { cn } from '@/shared/lib/cn'
import { buildFlatModels } from '../../model/flat-models'
import { resolveProjectProviderRestriction } from '../../state/project-model-selection'
import { useProviderStore } from '../../state/provider-store'
import { ModelSelectorDropdown } from './ModelSelectorDropdown'
import type { ModelSelectorMode } from './ModelSelectorModeRows'
import { ModelSelectorTrigger, NO_MODEL_LABEL } from './ModelSelectorTrigger'
import type { FlatModel } from './types'
import type { ModelSelectorInherit } from './ModelSelectorInheritRow'
import { useListFocusReturn } from './useListFocusReturn'

interface ModelSelectorProps {
  value: SupportedModelId | undefined
  onChange: (model: SupportedModelId) => void
  settings: Settings
  providerModels: ProviderInfo[]
  className?: string
  disabled?: boolean
  fallbackLabel?: string
  title?: string
  /**
   * A first choice that is no model: the agent of a Waggle pair that runs on the Session's model.
   * While `selected`, the trigger shows its `label` and no model is marked.
   */
  inherit?: ModelSelectorInherit
  /**
   * Waggle modes offered at the top of the list. While one is running, `activeMode` names it:
   * the trigger shows its label and icon, and no model is marked.
   */
  modes?: readonly ModelSelectorMode[]
  activeMode?: { readonly id: ModelSelectorMode['id']; readonly label: string }
}

/** The trigger's words: the chosen "Session model" choice or model, else the call to action. */
function triggerLabel(
  inherit: ModelSelectorInherit | undefined,
  selectedModel: FlatModel | undefined,
  fallbackLabel: string | undefined,
  modeLabel: string | undefined,
) {
  const chosen = modeLabel ?? (inherit?.selected ? inherit.label : selectedModel?.name)
  return chosen ?? fallbackLabel ?? NO_MODEL_LABEL
}

/** The model the list marks: none while the "Session model" choice or a Waggle mode stands in. */
function markedModel(
  models: readonly FlatModel[],
  value: SupportedModelId | undefined,
  inherit: ModelSelectorInherit | undefined,
  activeMode: ModelSelectorProps['activeMode'],
) {
  if (inherit?.selected || activeMode !== undefined) return undefined
  return models.find((model) => model.id === value)
}

/** A list of choices is a listbox; with none to offer the popup is a dialog saying why. */
function popupRole(
  models: readonly FlatModel[],
  inherit: ModelSelectorInherit | undefined,
  modes: readonly ModelSelectorMode[] | undefined,
) {
  return models.length > 0 || inherit || (modes?.length ?? 0) > 0 ? 'listbox' : 'dialog'
}

/** A Waggle mode, closing the list once it is taken like any model. */
function modesThatClose(modes: readonly ModelSelectorMode[] | undefined, close: () => void) {
  return modes?.map((mode) => ({
    ...mode,
    onSelect: () => {
      mode.onSelect()
      close()
    },
  }))
}

/** The "Session model" choice, closing the list once it is taken like any model. */
function inheritThatCloses(inherit: ModelSelectorInherit | undefined, close: () => void) {
  if (!inherit) return undefined
  return {
    ...inherit,
    onSelect: () => {
      inherit.onSelect()
      close()
    },
  }
}

/**
 * The model picker. While `disabled` it stays focusable (`aria-disabled`) and `title` becomes its
 * description, so keyboard and screen reader users can reach the reason it is unavailable. A list
 * open when it becomes disabled closes, and focus inside the list returns to the trigger.
 */
export function ModelSelector({
  value,
  onChange,
  settings,
  providerModels,
  className,
  disabled = false,
  fallbackLabel,
  title,
  inherit,
  modes,
  activeMode,
}: ModelSelectorProps) {
  const [isOpen, setIsOpen] = useState(false)
  // Disabling closes the list rather than hiding it, so it cannot reopen when re-enabled.
  if (disabled && isOpen) setIsOpen(false)
  const ref = useRef<HTMLDivElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const forgetListFocus = useListFocusReturn({
    disabled,
    rootRef: ref,
    listRef: dropdownRef,
    triggerRef,
  })

  // In a narrow window (a Session pop-out) the list would open past the window's edge.
  useKeepPanelInsideWindow({ enabled: isOpen && !disabled, panelRef: dropdownRef, anchorRef: ref })

  const projectProviderOverride = useProviderStore((state) => state.projectProviderOverride)
  const providerRestriction = resolveProjectProviderRestriction(settings, projectProviderOverride)
  const flatModels = buildFlatModels(providerModels, settings, providerRestriction)
  const selectedModel = markedModel(flatModels, value, inherit, activeMode)

  function closeList() {
    forgetListFocus()
    setIsOpen(false)
  }

  // A press outside only closes the list, and leaves focus where Escape leaves it: on the trigger.
  function closeFromOutside() {
    closeList()
    triggerRef.current?.focus()
  }
  useClickOutside(ref, closeFromOutside, isOpen && !disabled)

  function selectModel(model: FlatModel) {
    onChange(model.id)
    closeList()
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeList()
      triggerRef.current?.focus()
    }
  }

  function triggerKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault()
      closeList()
      return
    }
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault()
      setIsOpen(true)
    }
  }

  return (
    <div ref={ref} className={cn('relative', className)}>
      <ModelSelectorTrigger
        triggerRef={triggerRef}
        disabled={disabled}
        title={title}
        popup={{ open: isOpen, role: popupRole(flatModels, inherit, modes) }}
        face={{
          label: triggerLabel(inherit, selectedModel, fallbackLabel, activeMode?.label),
          provider: selectedModel?.provider,
          ...(activeMode ? { modeId: activeMode.id } : {}),
        }}
        onToggle={() => {
          if (isOpen) closeList()
          else setIsOpen(true)
        }}
        onKeyDown={triggerKeyDown}
      />

      {isOpen && !disabled && (
        <ModelSelectorDropdown
          dropdownRef={dropdownRef}
          models={flatModels}
          selectedModel={selectedModel}
          onKeyDown={handleKeyDown}
          onSelectModel={selectModel}
          inherit={inheritThatCloses(inherit, closeList)}
          modes={modesThatClose(modes, closeList)}
          {...(providerRestriction && settings.enabledModels.length > 0
            ? {
                restriction: {
                  allowedProviders: providerModels
                    .filter((group) => providerRestriction.allows(group.provider))
                    .map((group) => group.displayName),
                },
              }
            : {})}
        />
      )}
    </div>
  )
}
