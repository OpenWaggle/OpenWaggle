import { useParallelWaggleSettings } from '../../hooks/useParallelWaggleSettings'
import { parallelSendBlock, parallelSendHint } from '../../lib/parallel-waggle-draft'
import { useComposerStore } from '../../state/composer-store'

/** The line beside Send in a Parallel Waggle: what it will do, or what it still needs. */
export function ParallelSendHint() {
  const draft = useComposerStore((state) => state.parallelWaggle)
  if (!draft) return null
  return <ParallelSendHintText draft={draft} />
}

function ParallelSendHintText({
  draft,
}: {
  readonly draft: NonNullable<ReturnType<typeof useComposerStore.getState>['parallelWaggle']>
}) {
  const { defaults } = useParallelWaggleSettings(draft)
  const block = parallelSendBlock(draft, defaults)
  return (
    <span
      data-testid="parallel-send-hint"
      className="min-w-0 truncate text-xs text-text-muted @max-xl/composer-toolbar:hidden"
    >
      {parallelSendHint(block, draft.models, draft)}
    </span>
  )
}
