import { X } from 'lucide-react'
import type { SessionContextRowState } from '@/features/git'
import { selectWorkingTreeStatus, useGitStore } from '@/features/git'
import { Button } from '@/shared/ui/Button'
import { DOCK_MENU_POPOVER_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { useBranchPickerController } from '../hooks/useBranchPickerController'
import { BranchPickerList } from './BranchPickerList'
import { BranchPickerSearch } from './BranchPickerSearch'
import { RunTargetTrigger } from './RunTargetTrigger'

const START_FROM_REMOTE_TITLE =
  "Uses the latest commit of the base branch's tracked remote branch, falling back to origin or the local branch when unavailable."

function worktreeTriggerLabel(input: {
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

interface RunTargetPickerProps {
  readonly strip: SessionContextRowState | null
  readonly onToast?: (message: string) => void
}

function WorktreeTargetFooter({
  checked,
  onCheckedChange,
  customBranch,
  onCustomBranchChange,
}: {
  readonly checked: boolean
  readonly onCheckedChange: (checked: boolean) => void
  readonly customBranch: string
  readonly onCustomBranchChange?: (branch: string | null) => void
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
      {onCustomBranchChange ? (
        <div className="relative flex items-center">
          <input
            aria-label="New worktree branch name"
            type="text"
            value={customBranch}
            onChange={(event) => onCustomBranchChange(event.target.value)}
            placeholder="Branch name (auto from prompt)"
            className="w-full rounded-md border border-border bg-bg px-2 py-1 pr-6 font-mono text-xs text-text-primary placeholder:font-sans placeholder:text-text-muted focus:border-accent focus:outline-none"
          />
          {customBranch ? (
            <Button
              variant="unstyled"
              type="button"
              aria-label="Clear custom branch name"
              onClick={() => onCustomBranchChange(null)}
              className="absolute right-1.5 rounded p-0.5 text-text-muted hover:bg-bg-hover hover:text-text-primary"
            >
              <X aria-hidden="true" className="size-3" />
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function resolveSelectedRunRef(
  isWorktree: boolean,
  worktreeBranch: string | null,
  baseRef: string | null | undefined,
  currentBranch: string | null,
) {
  if (!isWorktree) return currentBranch
  return worktreeBranch ?? baseRef ?? null
}

function resolveRunTargetView(input: {
  readonly strip: SessionContextRowState | null
  readonly worktreeBranch: string | null
  readonly currentBranch: string | null
  readonly allBranches: readonly { readonly name: string; readonly isRemote: boolean }[]
}) {
  const isWorktree = input.strip?.workspaceKind === 'worktree'
  const isExistingWorktree = isWorktree && Boolean(input.strip?.existingWorkspaceId)
  const isWorktreeBase = isWorktree && input.strip?.worktreePath == null && !isExistingWorktree
  const selectedRef = resolveSelectedRunRef(
    isWorktree,
    input.worktreeBranch,
    input.strip?.baseRef,
    input.currentBranch,
  )
  const selectedRefIsRemote =
    selectedRef !== null &&
    input.allBranches.some((branch) => branch.name === selectedRef && branch.isRemote)
  const displayLabel = worktreeTriggerLabel({
    isWorktreeBase,
    selectedRef,
    selectedRefIsRemote,
    startFromOrigin: input.strip?.startFromOrigin === true,
  })
  return {
    isWorktree,
    isExistingWorktree,
    isWorktreeBase,
    selectedRef,
    displayLabel,
    isMissing: isWorktreeBase && input.strip?.baseRef == null,
  }
}

/**
 * The single ref chooser for the composer row: one control, one question — which
 * ref does the next send run on?
 *
 * Selecting a ref means different things per Workspace kind, and that is the
 * point of merging the two old controls: running in place checks the ref out,
 * while creating a worktree records it as the base to branch from. Previously
 * those were two chips showing the same branch string with no indication of
 * which one governed the send.
 */
export function RunTargetPicker({ strip, onToast }: RunTargetPickerProps) {
  const controller = useBranchPickerController({ ...(onToast === undefined ? {} : { onToast }) })
  const worktreeBranch = useGitStore((state) =>
    strip?.worktreePath == null
      ? null
      : (selectWorkingTreeStatus(state, strip.worktreePath).status?.branch ?? null),
  )
  if (!controller.projectPath) return null

  const target = resolveRunTargetView({
    strip,
    worktreeBranch,
    currentBranch: controller.currentBranch,
    allBranches: controller.allBranches,
  })

  if (strip?.editable === false || target.isExistingWorktree) {
    return (
      <RunTargetTrigger
        {...(target.displayLabel === undefined ? {} : { displayLabel: target.displayLabel })}
        isMissing={target.isMissing}
        isOpen={false}
        onToggle={() => {}}
        readOnly
        selectedRef={target.selectedRef}
      />
    )
  }

  function setBranchMenuOpen(open: boolean) {
    if (!open) controller.setBranchQuery('')
    controller.openMenu(open ? 'branch' : null)
  }

  function selectRef(name: string) {
    if (target.isWorktree && strip) {
      strip.setBaseRef(name)
      setBranchMenuOpen(false)
      return
    }
    void controller.checkoutBranch(name)
  }

  return (
    <Popover
      ariaLabel="Choose a run target"
      open={controller.branchMenuOpen}
      onOpenChange={setBranchMenuOpen}
      placement="top-end"
      className={DOCK_MENU_POPOVER_CLASS}
      role="dialog"
      trigger={
        <RunTargetTrigger
          {...(target.displayLabel === undefined ? {} : { displayLabel: target.displayLabel })}
          selectedRef={target.selectedRef}
          isOpen={controller.branchMenuOpen}
          isMissing={target.isMissing}
          onToggle={setBranchMenuOpen}
        />
      }
    >
      <BranchPickerSearch
        query={controller.branchQuery}
        isBranchActionRunning={controller.isBranchActionRunning}
        onQueryChange={controller.setBranchQuery}
      />
      <BranchPickerList
        filteredBranches={controller.filteredBranches}
        localBranches={controller.localBranches}
        remoteBranches={controller.remoteBranches}
        selectedRef={target.selectedRef}
        onSelectRef={selectRef}
      />
      {target.isWorktreeBase && strip ? (
        <WorktreeTargetFooter
          checked={strip.startFromOrigin}
          onCheckedChange={strip.setStartFromOrigin}
          customBranch={strip.customBranch ?? ''}
          {...(strip.setCustomBranch ? { onCustomBranchChange: strip.setCustomBranch } : {})}
        />
      ) : null}
    </Popover>
  )
}
