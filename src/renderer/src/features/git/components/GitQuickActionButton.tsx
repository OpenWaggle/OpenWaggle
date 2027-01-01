import { match } from '@openwaggle/ts-match'
import type { GitStackedAction, VcsStatus } from '@shared/types/git'
import { Button } from '@/shared/ui/Button'
import { resolveQuickAction } from '../lib/git-quick-action'

interface GitQuickActionButtonProps {
  readonly status: VcsStatus | null
  readonly isBusy: boolean
  /** False hides the "Publish repository" action when no connected host supports creating repos. */
  readonly publishAvailable?: boolean
  readonly onRunAction: (action: GitStackedAction) => void
  readonly onPull: () => void
  readonly onOpenChangeRequest: () => void
  readonly onPublish: () => void
}

/**
 * Presentational smart quick-action button. All decision logic lives in the
 * pure resolveQuickAction; this component only renders the resolved action and
 * dispatches the matching callback.
 */
export function GitQuickActionButton({
  status,
  isBusy,
  publishAvailable = true,
  onRunAction,
  onPull,
  onOpenChangeRequest,
  onPublish,
}: GitQuickActionButtonProps) {
  const quickAction = resolveQuickAction(status, isBusy)

  if (quickAction.kind === 'open_publish' && !publishAvailable) return null

  const handleClick = () => {
    match(quickAction.kind)
      .with('run_action', () => {
        if (quickAction.action) onRunAction(quickAction.action)
      })
      .with('run_pull', () => onPull())
      .with('open_pr', () => onOpenChangeRequest())
      .with('open_publish', () => onPublish())
      .with('show_hint', () => {})
      .exhaustive()
  }

  return (
    <Button
      variant="primary"
      size="xs"
      type="button"
      disabled={quickAction.disabled}
      title={quickAction.hint}
      onClick={handleClick}
    >
      {quickAction.label}
    </Button>
  )
}
