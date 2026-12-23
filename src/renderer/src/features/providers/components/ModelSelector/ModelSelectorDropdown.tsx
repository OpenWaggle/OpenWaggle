import { type RefObject, useEffect, useId, useRef } from 'react'
import { useProviderStore } from '../../state/provider-store'
import { ModelSelectorInheritRow, type ModelSelectorInherit } from './ModelSelectorInheritRow'
import { ModelSelectorList } from './ModelSelectorList'
import { type ModelSelectorMode, ModelSelectorModeRows } from './ModelSelectorModeRows'
import type { FlatModel } from './types'

// In rem, so the list grows with the interface scale as its text does: a fixed 220px cut a model's
// name to its first six letters at 125%. The window's fit narrows it.
const DROPDOWN_WIDTH = '13.75rem'
const DROPDOWN_MAX_HEIGHT = '20rem'
const VERTICAL_GAP = 4

interface ModelSelectorDropdownProps {
  readonly dropdownRef: RefObject<HTMLDivElement | null>
  readonly models: readonly FlatModel[]
  readonly selectedModel: FlatModel | undefined
  readonly onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
  readonly onSelectModel: (model: FlatModel) => void
  /** Present when a provider restriction narrows the project, so an empty list can say why. */
  readonly restriction?: { readonly allowedProviders: readonly string[] }
  /** A first choice that is no model; with it the list is never empty. */
  readonly inherit: ModelSelectorInherit | undefined
  /** Waggle modes offered above the models; with them the list is never empty. */
  readonly modes: readonly ModelSelectorMode[] | undefined
}

const DROPDOWN_CLASS =
  'absolute z-[9999] flex flex-col overflow-hidden rounded-xl border border-border bg-bg p-1.5 shadow-2xl'
const DROPDOWN_STYLE = {
  bottom: `calc(100% + ${VERTICAL_GAP}px)`,
  left: 0,
  width: DROPDOWN_WIDTH,
  maxHeight: DROPDOWN_MAX_HEIGHT,
}

/**
 * Why the picker has no models: the provider catalog failed to load, a provider restriction
 * narrowed the project to providers with no enabled model, or none is enabled.
 */
function ModelSelectorEmptyState({
  id,
  restriction,
}: {
  readonly id: string
  readonly restriction?: { readonly allowedProviders: readonly string[] }
}) {
  const catalogLoadError = useProviderStore((s) => s.loadError)
  if (restriction) {
    const allowed = restriction.allowedProviders.join(', ')
    return (
      <div id={id} className="px-3 py-4 text-center">
        <p className="text-xs text-text-tertiary">No enabled model for this project's providers.</p>
        <p className="mt-1 text-xs text-text-muted">
          This project allows {allowed.length > 0 ? allowed : 'no provider'}. Enable one of their
          models in Settings → Connections, or adjust its provider restrictions.
        </p>
      </div>
    )
  }
  if (catalogLoadError !== null) {
    return (
      <div id={id} className="px-3 py-4 text-center">
        <p className="text-xs text-error-text">Couldn't load providers.</p>
        <p className="mt-1 text-xs text-text-muted">Retry in Settings → Connections.</p>
      </div>
    )
  }
  return (
    <div id={id} className="px-3 py-4 text-center">
      <p className="text-xs text-text-tertiary">No models configured.</p>
      <p className="mt-1 text-xs text-text-muted">Go to Settings → Connections to enable models.</p>
    </div>
  )
}

export function ModelSelectorDropdown({
  dropdownRef,
  models,
  selectedModel,
  onKeyDown,
  onSelectModel,
  restriction,
  inherit,
  modes,
}: ModelSelectorDropdownProps) {
  const hasModes = modes !== undefined && modes.length > 0
  const isEmpty = models.length === 0 && !inherit && !hasModes
  const emptyStateId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  // The empty dialog has no option to tab to, so it takes focus to be read and closed with Escape.
  useEffect(() => {
    if (isEmpty) dialogRef.current?.focus()
  }, [isEmpty])

  // A listbox may only own options, so with none the popup is a dialog holding the notice. The
  // non-modal `<dialog open>` fills the positioned panel; its user-agent box styles are reset.
  if (isEmpty) {
    return (
      <div
        ref={dropdownRef}
        data-model-picker-open
        className={DROPDOWN_CLASS}
        style={DROPDOWN_STYLE}
      >
        <dialog
          ref={dialogRef}
          open
          aria-label="Models"
          aria-describedby={emptyStateId}
          tabIndex={-1}
          onKeyDown={onKeyDown}
          className="static m-0 w-full border-0 bg-transparent p-0 text-inherit"
        >
          <ModelSelectorEmptyState id={emptyStateId} {...(restriction ? { restriction } : {})} />
        </dialog>
      </div>
    )
  }

  return (
    <div
      ref={dropdownRef}
      role="listbox"
      data-model-picker-open
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={DROPDOWN_CLASS}
      style={DROPDOWN_STYLE}
    >
      <div className="overflow-y-auto">
        {hasModes ? <ModelSelectorModeRows modes={modes} /> : null}
        {inherit ? <ModelSelectorInheritRow inherit={inherit} /> : null}
        <ModelSelectorList
          models={models}
          selectedModel={selectedModel}
          onSelectModel={onSelectModel}
        />
      </div>
    </div>
  )
}
