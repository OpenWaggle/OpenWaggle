import { Plus } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { type ParallelWaggleDraft } from '../../lib/parallel-waggle-draft'
import { canAddPromptVariant, withVariantAdded } from '../../lib/parallel-waggle-variants'
import { DOCK_QUIET_BUTTON_CLASS } from './dock-styles'
import { applyVariantTransition } from './ParallelVariantTabs'

/**
 * Starts comparing a second prompt. Once variants exist their tabs, inside the card above the
 * editor, carry the "+", and this button is gone.
 */
export function ParallelAddVariant({ draft }: { readonly draft: ParallelWaggleDraft }) {
  return (
    <Button
      variant="unstyled"
      disabled={!canAddPromptVariant(draft)}
      aria-label="Add prompt variant"
      title="Add prompt variant"
      className={cn(DOCK_QUIET_BUTTON_CLASS, 'shrink-0')}
      onClick={() => applyVariantTransition((current, text) => withVariantAdded(current, text))}
    >
      <Plus aria-hidden="true" className="size-3 shrink-0" />
    </Button>
  )
}
