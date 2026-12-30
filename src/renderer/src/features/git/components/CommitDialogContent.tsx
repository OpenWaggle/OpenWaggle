import type { GitStatusSummary } from '@shared/types/git'
import { Loader2, RefreshCw } from 'lucide-react'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Checkbox } from '@/shared/ui/Checkbox'
import { Textarea } from '@/shared/ui/Textarea'
import { diffCountsText } from '@/shared/lib/diff-counts'

const ROWS = 3
const COMMIT_MESSAGE_ID = 'commit-message'

const STATUS_CLASS: Record<string, string> = {
  modified: 'text-text-secondary',
  added: 'text-success',
  deleted: 'text-error',
  renamed: 'text-accent',
  copied: 'text-accent',
  untracked: 'text-text-tertiary',
  unknown: 'text-text-tertiary',
}

interface CommitDialogBodyProps {
  readonly status: GitStatusSummary | null
  readonly statusError: string | null
  readonly error: string | null
  readonly isRefreshing: boolean
  readonly form: {
    readonly message: string
    readonly amend: boolean
    readonly selectedPaths: ReadonlySet<string>
  }
  readonly actions: {
    readonly onRefresh: () => void
    readonly onMessageChange: (message: string) => void
    readonly onAmendChange: (amend: boolean) => void
    readonly onTogglePath: (filePath: string) => void
    readonly onToggleAll: () => void
  }
}

export function CommitDialogBody({
  status,
  statusError,
  error,
  isRefreshing,
  form,
  actions,
}: CommitDialogBodyProps) {
  const changedFiles = status?.changedFiles ?? []
  return (
    <div className="space-y-4 p-4">
      <CommitStatusSummary
        status={status}
        selectedCount={form.selectedPaths.size}
        isRefreshing={isRefreshing}
        onRefresh={actions.onRefresh}
      />
      {statusError && <p className="text-sm text-error">{statusError}</p>}
      {error && <p className="text-sm text-error">{error}</p>}
      <CommitMessageFields form={form} actions={actions} />
      <ChangedFilesSelector
        changedFiles={changedFiles}
        selectedPaths={form.selectedPaths}
        onToggleAll={actions.onToggleAll}
        onTogglePath={actions.onTogglePath}
      />
    </div>
  )
}

function CommitStatusSummary({
  status,
  selectedCount,
  isRefreshing,
  onRefresh,
}: {
  readonly status: GitStatusSummary | null
  readonly selectedCount: number
  readonly isRefreshing: boolean
  readonly onRefresh: () => void
}) {
  const { spinning, trigger } = useRefreshFeedback(isRefreshing)
  return (
    <div className="flex items-center justify-between rounded-md border border-border bg-bg px-3 py-2">
      <div className="text-sm text-text-secondary">
        {status
          ? [
              `${selectedCount}/${status.filesChanged} files selected`,
              diffCountsText(status.additions, status.deletions),
            ]
              .filter(Boolean)
              .join(' • ')
          : 'Git status unavailable'}
      </div>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => {
          trigger()
          onRefresh()
        }}
        title="Refresh status"
        aria-busy={isRefreshing}
        disabled={isRefreshing}
      >
        <RefreshCw
          aria-hidden="true"
          className={cn('size-3.5', spinning && REFRESH_ICON_SPIN_CLASS)}
        />
        Refresh
      </Button>
    </div>
  )
}

function CommitMessageFields({
  form,
  actions,
}: {
  readonly form: { readonly message: string; readonly amend: boolean }
  readonly actions: {
    readonly onMessageChange: (message: string) => void
    readonly onAmendChange: (amend: boolean) => void
  }
}) {
  return (
    <>
      <label className="block" htmlFor={COMMIT_MESSAGE_ID}>
        <span className="mb-1.5 block text-sm font-medium text-text-secondary">Commit message</span>
        <Textarea
          id={COMMIT_MESSAGE_ID}
          rows={ROWS}
          value={form.message}
          onChange={(e) => actions.onMessageChange(e.target.value)}
          placeholder="Describe your changes"
          resize="none"
          className="rounded-md border-border text-sm text-text-primary placeholder:text-text-tertiary focus:border-accent/50"
        />
      </label>
      <Checkbox
        checked={form.amend}
        onChange={(e) => actions.onAmendChange(e.target.checked)}
        label="Amend last commit"
      />
    </>
  )
}

function ChangedFilesSelector({
  changedFiles,
  selectedPaths,
  onToggleAll,
  onTogglePath,
}: {
  readonly changedFiles: NonNullable<GitStatusSummary['changedFiles']>
  readonly selectedPaths: ReadonlySet<string>
  readonly onToggleAll: () => void
  readonly onTogglePath: (filePath: string) => void
}) {
  return (
    <div className="max-h-55 overflow-y-auto rounded-md border border-border bg-bg">
      {changedFiles.length > 0 && (
        <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
          <Checkbox checked={selectedPaths.size === changedFiles.length} onChange={onToggleAll} />
          <span className="text-xs font-medium text-text-tertiary">
            {selectedPaths.size === changedFiles.length ? 'Deselect all' : 'Select all'}
          </span>
        </div>
      )}
      {changedFiles.length === 0 ? (
        <div className="px-3 py-2 text-sm text-text-tertiary">No file changes detected.</div>
      ) : (
        changedFiles.map((file) => (
          <Checkbox
            key={file.path}
            checked={selectedPaths.has(file.path)}
            onChange={() => onTogglePath(file.path)}
            label={
              <>
                <span className={cn('flex-1 truncate text-sm', STATUS_CLASS[file.status])}>
                  {file.path}
                </span>
                <span className="shrink-0 text-xs text-text-tertiary">
                  {diffCountsText(file.additions, file.deletions)}
                </span>
              </>
            }
            labelClassName="border-b border-border px-3 py-1.5 last:border-b-0 hover:bg-bg-hover transition-colors"
          />
        ))
      )}
    </div>
  )
}

interface CommitDialogFooterProps {
  readonly canSubmit: boolean
  readonly isCommitting: boolean
  readonly onClose: () => void
  readonly onCommit: () => void
}

export function CommitDialogFooter({
  canSubmit,
  isCommitting,
  onClose,
  onCommit,
}: CommitDialogFooterProps) {
  return (
    <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
      <Button variant="secondary" onClick={onClose}>
        Cancel
      </Button>
      <Button
        variant={canSubmit ? 'primary' : 'secondary'}
        onClick={onCommit}
        disabled={!canSubmit}
      >
        {isCommitting && <Loader2 className="size-3.5 animate-spin" />}
        Commit
      </Button>
    </div>
  )
}
