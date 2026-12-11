import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { Settings } from '@shared/types/settings'
import type { ResolvedProviderRestriction } from '@shared/utils/provider-restriction'
import { useEffect, useRef, useState } from 'react'
import { useKeepPanelInsideWindow } from '@/shared/hooks/useKeepPanelInsideWindow'
import { cn } from '@/shared/lib/cn'
import { formatContextWindow } from '@/shared/lib/format-tokens'
import { resolveProjectProviderRestriction } from '../../state/project-model-selection'
import { useProviderStore } from '../../state/provider-store'
import { ModelSelectorDropdown } from './ModelSelectorDropdown'
import { ModelSelectorTrigger, NO_MODEL_LABEL } from './ModelSelectorTrigger'
import type { FlatModel } from './types'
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
}

/**
 * enabledModels contains canonical Pi refs: "provider/modelId".
 * The composer only shows curated models that Pi currently reports as runnable.
 */
function toFlatModel(group: ProviderInfo, model: ProviderInfo['models'][number]) {
  const modelRef = model.id.trim()
  if (!modelRef || !model.available) return null

  return {
    id: SupportedModelId(modelRef),
    modelId: model.modelId,
    name: model.name.trim() || model.modelId,
    provider: group.provider,
    providerName: group.displayName,
    ...(model.contextWindow
      ? { contextWindowLabel: formatContextWindow(model.contextWindow) }
      : {}),
  } satisfies FlatModel
}

function buildAvailableModelLookup(providerModels: readonly ProviderInfo[]) {
  const modelLookup = new Map<string, FlatModel>()

  for (const group of providerModels) {
    for (const model of group.models) {
      const flatModel = toFlatModel(group, model)
      if (flatModel) modelLookup.set(flatModel.id, flatModel)
    }
  }

  return modelLookup
}

function readEnabledModel(
  modelKey: string,
  modelLookup: ReadonlyMap<string, FlatModel>,
  seen: Set<string>,
) {
  const modelRef = modelKey.trim()
  if (seen.has(modelRef)) return null

  seen.add(modelRef)
  return modelLookup.get(modelRef) ?? null
}

function sortModelsByProvider(models: FlatModel[]) {
  return models.slice().sort((a, b) => {
    if (a.provider !== b.provider) return a.provider.localeCompare(b.provider)
    return 0
  })
}

function buildFlatModels(
  providerModels: readonly ProviderInfo[],
  settings: Settings,
  providerRestriction: ResolvedProviderRestriction | null,
) {
  if (settings.enabledModels.length === 0) return []

  const modelLookup = buildAvailableModelLookup(providerModels)
  const models: FlatModel[] = []
  const seen = new Set<string>()

  for (const key of settings.enabledModels) {
    const model = readEnabledModel(key, modelLookup, seen)
    // A provider restriction only removes: the project offers its enabled models of allowed
    // providers, and never edits the app-wide enabled list (CONTEXT.md, "Provider restriction").
    if (model && (!providerRestriction || providerRestriction.allows(model.provider))) {
      models.push(model)
    }
  }

  return sortModelsByProvider(models)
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
  const selectedModel = flatModels.find((m) => m.id === value)

  function closeList() {
    forgetListFocus()
    setIsOpen(false)
  }

  // Outside-click handler
  useEffect(() => {
    if (!isOpen) return

    function onMouseDown(event: MouseEvent) {
      if (!(event.target instanceof Node)) return
      if (ref.current?.contains(event.target)) return
      if (dropdownRef.current?.contains(event.target)) return
      forgetListFocus()
      setIsOpen(false)
    }

    document.addEventListener('mousedown', onMouseDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
    }
  }, [isOpen, forgetListFocus])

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
        popup={{ open: isOpen, role: flatModels.length > 0 ? 'listbox' : 'dialog' }}
        label={selectedModel?.name ?? fallbackLabel ?? NO_MODEL_LABEL}
        provider={selectedModel?.provider}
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
