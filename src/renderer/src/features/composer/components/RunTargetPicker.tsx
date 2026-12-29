import { isValidGitBranchName } from '@shared/utils/worktree'
import { X } from 'lucide-react'
import { useState } from 'react'
import type { SessionContextRowState } from '@/features/git'
import { selectWorkingTreeStatus, useGitStore } from '@/features/git'
import { Button } from '@/shared/ui/Button'
import { DOCK_MENU_POPOVER_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { TextInput } from '@/shared/ui/TextInput'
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

const CHANGE_REQUEST_REF_PREFIX = 'refs/openwaggle/change-requests/'

function isPendingChangeRequestBranch(strip: SessionContextRowState | null) {
  return (
    strip?.workspaceKind === 'worktree' &&
    strip.worktreePath == null &&
    !strip.existingWorkspaceId &&
    Boolean(strip.worktreeBranch) &&
    !strip.customBranch &&
    strip.baseRef?.startsWith(CHANGE_REQUEST_REF_PREFIX) === true
  )
}

function resolvePersistedBranch(strip: SessionContextRowState | null) {
  if (!strip) return ''
  if (strip.customBranch != null) return strip.customBranch
  return isPendingChangeRequestBranch(strip) ? '' : (strip.worktreeBranch ?? '')
}

function resolveSelectedRunRef(
  strip: SessionContextRowState | null,
  isWorktree: boolean,
  isExistingWorktree: boolean,
  isWorktreeBase: boolean,
  worktreeBranch: string | null,
  currentBranch: string | null,
) {
  if (!isWorktree || !strip) return currentBranch
  if (isExistingWorktree) {
    const selected = strip.reusableWorktrees?.find(
      (worktree) => worktree.workspaceId === strip.existingWorkspaceId,
    )
    return selected?.branch ?? worktreeBranch ?? strip.baseRef ?? null
  }
  return worktreeBranch ?? (isWorktreeBase ? null : strip.worktreeBranch) ?? strip.baseRef ?? null
}

function resolveRunTargetView(input: {
  readonly strip: SessionContextRowState | null
  readonly worktreeBranch: string | null
  readonly currentBranch: string | null
  readonly allBranches: readonly { readonly name: string; readonly isRemote: boolean }[]
}) {
  const { strip } = input
  const isWorktree = strip?.workspaceKind === 'worktree'
  const isExistingWorktree = isWorktree && Boolean(strip.existingWorkspaceId)
  const isWorktreeBase =
    isWorktree &&
    strip.worktreePath == null &&
    !isExistingWorktree &&
    !isPendingChangeRequestBranch(strip)
  const selectedRef = resolveSelectedRunRef(
    strip,
    isWorktree,
    isExistingWorktree,
    isWorktreeBase,
    input.worktreeBranch,
    input.currentBranch,
  )
  const selectedRefIsRemote =
    selectedRef !== null && input.allBranches.some((b) => b.name === selectedRef && b.isRemote)
  const displayLabel = worktreeTriggerLabel({
    isWorktreeBase,
    selectedRef,
    selectedRefIsRemote,
    startFromOrigin: strip?.startFromOrigin === true,
  })
  return {
    isWorktree,
    isExistingWorktree,
    isWorktreeBase,
    selectedRef,
    displayLabel,
    isMissing: isWorktreeBase && strip.baseRef == null,
  }
}

/**
 * The single ref chooser for the composer row: one control, one question — which
 * ref does the next send run on?
 */
export function RunTargetPicker({ strip, onToast }: RunTargetPickerProps) {
  const controller = useBranchPickerController({ ...(onToast === undefined ? {} : { onToast }) })
  const worktreeBranch = useGitStore((state) =>
    strip?.worktreePath == null
      ? null
      : (selectWorkingTreeStatus(state, strip.worktreePath).status?.branch ?? null),
  )
  const persistedBranch = resolvePersistedBranch(strip)
  const [draftState, setDraftState] = useState<{
    readonly synced: string
    readonly value: string
  }>({ synced: persistedBranch, value: persistedBranch })
  const draftBranch = draftState.synced === persistedBranch ? draftState.value : persistedBranch
  const trimmedDraft = draftBranch.trim()
  const branchInvalid = trimmedDraft.length > 0 && !isValidGitBranchName(trimmedDraft)

  if (!controller.projectPath) return null

  /*
   * Once a worktree exists, the run target is the branch actually checked out inside
   * it, which `controller.currentBranch` reports because status is keyed to this
   * session's working path (ADR 0018). Before it exists there is no such branch yet,
   * so the chip shows its named branch (e.g. from "Work on this") or the base ref
   * the worktree will be forked from.
   */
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

  function commitCustomBranch() {
    if (!strip?.setCustomBranch) return
    if (trimmedDraft.length > 0 && !isValidGitBranchName(trimmedDraft)) return
    setDraftState({ synced: persistedBranch, value: trimmedDraft })
    if (trimmedDraft !== persistedBranch.trim()) {
      strip.setCustomBranch(trimmedDraft || null)
    }
  }

  function setBranchMenuOpen(open: boolean) {
    if (!open) {
      commitCustomBranch()
      controller.setBranchQuery('')
    }
    controller.openMenu(open ? 'branch' : null)
  }

  function selectRef(name: string) {
    if (target.isWorktree && strip) {
      commitCustomBranch()
      strip.setBaseRef(name)
      controller.setBranchQuery('')
      controller.openMenu(null)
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
          draftBranch={draftBranch}
          branchInvalid={branchInvalid}
          onDraftBranchChange={(value) => setDraftState({ synced: persistedBranch, value })}
          onCommitBranch={commitCustomBranch}
          onClearBranch={() => {
            setDraftState({ synced: persistedBranch, value: '' })
            strip.setCustomBranch?.(null)
          }}
          showBranchInput={Boolean(strip.setCustomBranch)}
        />
      ) : null}
    </Popover>
  )
}
