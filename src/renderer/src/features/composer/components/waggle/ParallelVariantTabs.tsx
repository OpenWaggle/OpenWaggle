import { Plus, X } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { setEditorDraft } from '../../lib/lexical-utils'
import { totalAttempts, type ParallelWaggleDraft } from '../../lib/parallel-waggle-draft'
import {
  activeVariantIndexOf,
  canAddPromptVariant,
  draftVariants,
  type VariantTransition,
  withVariantAdded,
  withVariantRemoved,
  withVariantSwitched,
} from '../../lib/parallel-waggle-variants'
import { useComposerStore } from '../../state/composer-store'

/** Applies a variant tab transition to both the composer store and the Lexical editor. */
export function applyVariantTransition(
  run: (draft: ParallelWaggleDraft, currentText: string) => VariantTransition,
) {
  const state = useComposerStore.getState()
  if (!state.parallelWaggle) return
  const next = run(state.parallelWaggle, state.input)
  state.setParallelWaggle(next.draft)
  if (next.editorText !== state.input) {
    state.setInput(next.editorText)
    if (state.lexicalEditor) setEditorDraft(state.lexicalEditor, next.editorText)
  }
  state.lexicalEditor?.focus()
}

/**
 * The A/B prompt variant tab strip above the model chips when a Parallel Waggle compares more
 * than one prompt (matching OpenChamber's ParallelComposerStrip).
 */
export function ParallelVariantTabs({ draft }: { readonly draft: ParallelWaggleDraft }) {
  const variants = draftVariants(draft)
  if (!variants) return null
  const activeIndex = activeVariantIndexOf(draft)
  const canAdd = canAddPromptVariant(draft)
  return (
    <div
      role="tablist"
      aria-label="Prompt variants"
      data-testid="parallel-variant-tabs"
      className="flex flex-wrap items-center gap-1 border-b border-border-light px-2.5 py-1"
    >
      <span className="mr-1 text-xs font-medium text-text-tertiary">Prompts</span>
      {variants.map((variant, index) => {
        const isActive = index === activeIndex
        const count = totalAttempts(variant.models)
        return (
          <div
            key={variant.label}
            className={cn(
              'inline-flex h-6 items-center rounded-md border text-xs transition-colors',
              isActive
                ? 'border-accent/40 bg-accent/12 text-text-primary'
                : 'border-border-light bg-bg-secondary/60 text-text-secondary hover:bg-bg-hover/70 hover:text-text-primary',
            )}
          >
            <Button
              variant="unstyled"
              role="tab"
              aria-selected={isActive}
              aria-label={`Prompt variant ${variant.label}`}
              className="inline-flex h-full items-center gap-1.5 px-2 text-xs"
              onClick={() =>
                applyVariantTransition((current, text) => withVariantSwitched(current, index, text))
              }
            >
              <span className="font-semibold">{variant.label}</span>
              <span className="tabular-nums text-xs text-text-tertiary">{count}</span>
            </Button>
            <Button
              variant="unstyled"
              aria-label={`Remove variant ${variant.label}`}
              title={`Remove variant ${variant.label}`}
              className="mr-0.5 inline-flex size-5 items-center justify-center rounded text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary"
              onClick={() =>
                applyVariantTransition((current, text) => withVariantRemoved(current, index, text))
              }
            >
              <X aria-hidden="true" className="size-3" />
            </Button>
          </div>
        )
      })}
      <Button
        variant="unstyled"
        disabled={!canAdd}
        aria-label="Add prompt variant"
        title="Add prompt variant"
        className="inline-flex h-6 items-center gap-1 rounded-md border border-dashed border-border px-1.5 text-xs text-text-tertiary transition-colors hover:border-text-muted hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-45"
        onClick={() => applyVariantTransition((current, text) => withVariantAdded(current, text))}
      >
        <Plus aria-hidden="true" className="size-3" />
      </Button>
    </div>
  )
}
