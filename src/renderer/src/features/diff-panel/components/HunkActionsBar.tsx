import { hunkActionFlags, type LocalHunkActionHandlers } from '../lib/hunk-actions'
import { Button } from '@/shared/ui/Button'

/** Stage, Unstage and Revert for one section of a file, drawn as a row under the section's first line. */
export function HunkActionsBar({
  filePath,
  hunkIndex,
  hunkActions,
}: {
  readonly filePath: string
  readonly hunkIndex: number
  readonly hunkActions: LocalHunkActionHandlers
}) {
  const flags = hunkActionFlags(filePath, hunkActions)
  const disabled = hunkActions.disabledReason !== undefined
  return (
    <div
      className="sticky left-0 flex w-full flex-wrap items-center justify-start gap-x-0.5 border-y border-border bg-diff-header-bg px-2 py-0.5 font-sans"
      data-hunk-actions={hunkIndex}
    >
      {flags.stage ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={disabled}
          title={hunkActions.disabledReason}
          onClick={() => hunkActions.onStageHunk(filePath, hunkIndex)}
        >
          Stage
        </Button>
      ) : null}
      {flags.unstage ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={disabled}
          title={hunkActions.disabledReason}
          onClick={() => hunkActions.onUnstageHunk(filePath, hunkIndex)}
        >
          Unstage
        </Button>
      ) : null}
      {flags.revert ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={disabled}
          title={hunkActions.disabledReason}
          onClick={() => hunkActions.onRevertHunk(filePath, hunkIndex)}
        >
          Revert
        </Button>
      ) : null}
    </div>
  )
}
