import { isValidGitBranchName } from '@shared/utils/worktree'
import { X } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import type { SessionContextRowState } from '@/features/git'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import type { BranchPickerExtraAction } from './BranchPickerList'

const START_FROM_REMOTE_TITLE =
  "Uses the latest commit of the base branch's tracked remote branch, falling back to origin or the local branch when unavailable."
const CHANGE_REQUEST_REF_PREFIX = 'refs/openwaggle/change-requests/'

export function worktreeTriggerLabel(input: {
  readonly isWorktreeBase: boolean
  readonly selectedRef: string | null
  readonly selectedRefIsRemote: boolean
  readonly startFromOrigin: boolean
}) {
  if (!input.isWorktreeBase || input.selectedRef === null) return undefined
  return input.startFromOrigin && !input.selectedRefIsRemote
    ? `From ${input.selectedRef} (remote)`
    : `From ${input.selectedRef}`
}

export function isPendingChangeRequestBranch(strip: SessionContextRowState | null) {
  return (
    strip?.workspaceKind === 'worktree' &&
    strip.worktreePath == null &&
    !strip.existingWorkspaceId &&
    Boolean(strip.worktreeBranch) &&
    !strip.customBranch &&
    strip.baseRef?.startsWith(CHANGE_REQUEST_REF_PREFIX) === true
  )
}

const PR_NUMBER_QUERY_RE = /^#(\d+)$/u
const PR_URL_QUERY_RE = /^https?:\/\/\S+\/(?:pull|merge_requests)\/(\d+)(?:[/?#]\S*)?$/iu

export function parseChangeRequestQuery(query: string) {
  const trimmed = query.trim()
  const numberMatch = PR_NUMBER_QUERY_RE.exec(trimmed)
  if (numberMatch?.[1]) {
    return { label: `PR #${numberMatch[1]}`, reference: trimmed } as const
  }
  const urlMatch = PR_URL_QUERY_RE.exec(trimmed)
  if (urlMatch?.[1]) {
    return { label: `PR #${urlMatch[1]}`, reference: trimmed } as const
  }
  return null
}

const EMPTY_EXTRA_ACTIONS: readonly BranchPickerExtraAction[] = []

export function buildWorktreeExtraActions(input: {
  readonly isWorktreeBase: boolean
  readonly query: string
  readonly allBranches: readonly { readonly name: string }[]
  readonly canSetCustomBranch: boolean
  readonly onUseCustomBranch: (branch: string) => void
  readonly onFetchChangeRequest: (reference: string) => void
}) {
  if (!input.isWorktreeBase) return EMPTY_EXTRA_ACTIONS
  const trimmed = input.query.trim()
  if (!trimmed) return EMPTY_EXTRA_ACTIONS
  const changeRequest = parseChangeRequestQuery(trimmed)
  if (changeRequest) {
    return [
      {
        id: 'fetch-change-request',
        kind: 'change-request',
        label: `Fetch ${changeRequest.label} as worktree base`,
        onSelect: () => input.onFetchChangeRequest(changeRequest.reference),
      },
    ] satisfies readonly BranchPickerExtraAction[]
  }
  if (!input.canSetCustomBranch || !isValidGitBranchName(trimmed)) {
    return EMPTY_EXTRA_ACTIONS
  }
  const normalized = trimmed.toLowerCase()
  if (input.allBranches.some((branch) => branch.name.toLowerCase() === normalized)) {
    return EMPTY_EXTRA_ACTIONS
  }
  return [
    {
      id: 'use-custom-branch',
      kind: 'branch',
      label: `Use "${trimmed}" as new worktree branch`,
      onSelect: () => input.onUseCustomBranch(trimmed),
    },
  ] satisfies readonly BranchPickerExtraAction[]
}

export function handleBranchSearchKeyDown(
  event: KeyboardEvent<HTMLInputElement>,
  input: {
    readonly optionCount: number
    readonly activeIndex: number
    readonly onSetActiveIndex: (index: number) => void
    readonly onActivateIndex: (index: number) => void
    readonly onClose: () => void
  },
) {
  if (event.nativeEvent.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    input.onClose()
    return
  }
  if (input.optionCount === 0) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    input.onSetActiveIndex(input.activeIndex < 0 ? 0 : (input.activeIndex + 1) % input.optionCount)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    input.onSetActiveIndex(input.activeIndex <= 0 ? input.optionCount - 1 : input.activeIndex - 1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    input.onActivateIndex(input.activeIndex >= 0 ? input.activeIndex : 0)
  }
}

export function WorktreeTargetFooter({
  checked,
  onCheckedChange,
  draftBranch,
  branchInvalid,
  onDraftBranchChange,
  onCommitBranch,
  onClearBranch,
  showBranchInput,
}: {
  readonly checked: boolean
  readonly onCheckedChange: (checked: boolean) => void
  readonly draftBranch: string
  readonly branchInvalid: boolean
  readonly onDraftBranchChange: (value: string) => void
  readonly onCommitBranch: () => void
  readonly onClearBranch: () => void
  readonly showBranchInput: boolean
}) {
  return (
    <div className="mt-1 space-y-2 border-t border-border px-2.5 pb-1.5 pt-2 text-xs text-text-secondary">
      <div className="flex items-center justify-between gap-3" title={START_FROM_REMOTE_TITLE}>
        <span className="truncate font-medium">Start from remote</span>
        <ToggleSwitch
          size="compact"
          checked={checked}
          onCheckedChange={onCheckedChange}
          label="Start from remote"
        />
      </div>
      {showBranchInput ? (
        <div className="space-y-1">
          <div className="relative flex items-center">
            <TextInput
              aria-label="New worktree branch name"
              aria-invalid={branchInvalid}
              type="text"
              inputSize="sm"
              monospace
              value={draftBranch}
              onChange={(event) => onDraftBranchChange(event.target.value)}
              onBlur={onCommitBranch}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  onCommitBranch()
                  return
                }
                if (event.key === 'Escape') onCommitBranch()
              }}
              placeholder="Branch name (auto from prompt)"
              className="h-7 px-2 pr-6 text-xs"
            />
            {draftBranch ? (
              <Button
                variant="unstyled"
                type="button"
                aria-label="Clear custom branch name"
                onClick={onClearBranch}
                className="absolute right-1.5 rounded p-0.5 text-text-muted hover:bg-bg-hover hover:text-text-primary"
              >
                <X aria-hidden="true" className="size-3" />
              </Button>
            ) : null}
          </div>
          {branchInvalid ? (
            <p className="text-xs text-error-text">Enter a valid Git branch name.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
