import { MAX_ATTEMPTS_PER_GROUP } from '@shared/constants/parallel-waggle'
import { Plus } from 'lucide-react'
import { ProviderModelIcon } from '@/features/providers/components'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import { useDockModels } from '../../hooks/useDockModels'
import { useParallelWaggleEdits } from '../../hooks/useParallelWaggleEdits'
import {
  modelThinkingLevels,
  type ParallelWaggleDraft,
  withModelAdded,
} from '../../lib/parallel-waggle-draft'
import { hasRoomInDraft } from '../../lib/parallel-waggle-variants'
import { DockPopover } from './DockPopover'
import { DOCK_ADD_CHIP_CLASS, DOCK_ADD_ICON_CLASS, DOCK_POPOVER_LABEL_CLASS } from './dock-styles'

const LIST_MAX_HEIGHT_CLASS = 'max-h-72 overflow-y-auto'

/** "Add model", or just its icon once there is a chip: a model already there gets one more Attempt. */
export function ParallelAddModel({ draft }: { readonly draft: ParallelWaggleDraft }) {
  const edit = useParallelWaggleEdits()
  const { providerModels, models } = useDockModels()
  const full = !hasRoomInDraft(draft)
  return (
    <DockPopover
      role="menu"
      ariaLabel="Add model"
      className={cn('w-64 p-1.5', LIST_MAX_HEIGHT_CLASS)}
      trigger={({ toggle }) => (
        <Button
          variant="unstyled"
          disabled={full}
          aria-label="Add model"
          title={
            full
              ? `A Parallel Waggle runs at most ${String(MAX_ATTEMPTS_PER_GROUP)} attempts.`
              : 'Add model'
          }
          className={draft.models.length > 0 ? DOCK_ADD_ICON_CLASS : DOCK_ADD_CHIP_CLASS}
          onClick={toggle}
        >
          <Plus aria-hidden="true" className="size-3.5 shrink-0" />
          {draft.models.length > 0 ? null : <span>Add model</span>}
        </Button>
      )}
    >
      {(close) => (
        <>
          <div className={DOCK_POPOVER_LABEL_CLASS}>Add model</div>
          {models.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-text-tertiary">
              No models available. Enable some in Settings → Connections.
            </p>
          ) : null}
          {models.map((model) => (
            <Button
              key={model.id}
              variant="unstyled"
              role="menuitem"
              className={cn(DENSE_MENU_ITEM_CLASS, 'min-h-8 py-1 text-xs')}
              onClick={() => {
                edit((current) =>
                  withModelAdded(current, model.id, modelThinkingLevels(providerModels, model.id)),
                )
                close()
              }}
            >
              <ProviderModelIcon provider={model.provider} className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{model.name}</span>
              {draft.models.some((entry) => entry.model === model.id) ? (
                <span className="shrink-0 text-text-muted">+1 attempt</span>
              ) : null}
            </Button>
          ))}
        </>
      )}
    </DockPopover>
  )
}
