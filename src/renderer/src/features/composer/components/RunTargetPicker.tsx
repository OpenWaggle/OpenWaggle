import { isValidGitBranchName } from '@shared/utils/worktree'
import { useId, useState } from 'react'
import type { SessionContextRowState } from '@/features/git'
import { selectWorkingTreeStatus, useGitStore } from '@/features/git'
import { DOCK_MENU_POPOVER_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { useBranchPickerController } from '../hooks/useBranchPickerController'
import { BranchPickerList, branchOptionId } from './BranchPickerList'
import { BranchPickerSearch } from './BranchPickerSearch'
import { RunTargetTrigger } from './RunTargetTrigger'
import {
  buildWorktreeExtraActions,
  handleBranchSearchKeyDown,
  WorktreeTargetFooter,
} from './RunTargetWorktreeFooter'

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

interface EditableRunTargetPopoverProps {
  readonly strip: SessionContextRowState | null
  readonly controller: ReturnType<typeof useBranchPickerController>
  readonly target: ReturnType<typeof resolveRunTargetView>
  readonly onToast: ((message: string) => void) | undefined
}

function useRunTargetCustomBranch(strip: SessionContextRowState | null) {
  const persisted = strip?.customBranch ?? ''
  const [draftState, setDraftState] = useState({ synced: persisted, value: persisted })
  const value = draftState.synced === persisted ? draftState.value : persisted
  const trimmed = value.trim()
  const invalid = trimmed.length > 0 && !isValidGitBranchName(trimmed)
  const commit = () => {
    if (!strip?.setCustomBranch || invalid) return
    setDraftState({ synced: persisted, value: trimmed })
    if (trimmed !== persisted.trim()) strip.setCustomBranch(trimmed || null)
  }
  const set = (next: string) => setDraftState({ synced: persisted, value: next })
  const apply = (branch: string) => {
    strip?.setCustomBranch?.(branch)
    setDraftState({ synced: persisted, value: branch })
  }
  const clear = () => {
    setDraftState({ synced: persisted, value: '' })
    strip?.setCustomBranch?.(null)
  }
  return { value, invalid, commit, set, apply, clear }
}

function useChangeRequestAdoption(
  strip: SessionContextRowState | null,
  onSuccess: () => void,
  onToast: ((message: string) => void) | undefined,
) {
  const [fetching, setFetching] = useState(false)
  async function adopt(reference: string) {
    if (!strip || fetching) return
    setFetching(true)
    const ok = await strip.checkoutChangeRequest(reference).catch(() => false)
    setFetching(false)
    if (ok) onSuccess()
    else onToast?.(`Could not fetch ${reference} as a worktree base.`)
  }
  return { fetching, adopt }
}

function EditableRunTargetPopover({
  strip,
  controller,
  target,
  onToast,
}: EditableRunTargetPopoverProps) {
  const listId = useId()
  const customBranch = useRunTargetCustomBranch(strip)
  const [navState, setNavState] = useState({ query: '', index: -1 })
  const closePicker = () => {
    controller.setBranchQuery('')
    setNavState({ query: '', index: -1 })
    controller.openMenu(null)
  }
  const changeRequest = useChangeRequestAdoption(strip, closePicker, onToast)

  function setBranchMenuOpen(open: boolean) {
    if (!open) {
      customBranch.commit()
      controller.setBranchQuery('')
      setNavState({ query: '', index: -1 })
    }
    controller.openMenu(open ? 'branch' : null)
  }

  function selectRef(name: string) {
    if (target.isWorktree && strip) {
      customBranch.commit()
      strip.setBaseRef(name)
      closePicker()
      return
    }
    void controller.checkoutBranch(name)
  }

  const orderedBranches = [...controller.localBranches, ...controller.remoteBranches]
  const extraActions = buildWorktreeExtraActions({
    isWorktreeBase: target.isWorktreeBase,
    query: controller.branchQuery,
    allBranches: controller.allBranches,
    canSetCustomBranch: Boolean(strip?.setCustomBranch),
    onUseCustomBranch: (branch) => {
      customBranch.apply(branch)
      closePicker()
    },
    onFetchChangeRequest: (reference) => void changeRequest.adopt(reference),
  })
  const optionCount = orderedBranches.length + extraActions.length
  const rawIndex = navState.query === controller.branchQuery ? navState.index : -1
  const activeIndex = rawIndex >= 0 && rawIndex < optionCount ? rawIndex : -1
  const activeOptionId = activeIndex >= 0 ? branchOptionId(listId, activeIndex) : undefined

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
        isBranchActionRunning={controller.isBranchActionRunning || changeRequest.fetching}
        onQueryChange={controller.setBranchQuery}
        listId={listId}
        {...(activeOptionId ? { activeOptionId } : {})}
        onKeyDown={(event) =>
          handleBranchSearchKeyDown(event, {
            optionCount,
            activeIndex,
            onSetActiveIndex: (index) => setNavState({ query: controller.branchQuery, index }),
            onActivateIndex: (index) => {
              const branch = orderedBranches[index]
              if (branch) selectRef(branch.name)
              else extraActions[index - orderedBranches.length]?.onSelect()
            },
            onClose: () => setBranchMenuOpen(false),
          })
        }
        placeholder={
          target.isWorktreeBase ? 'Search branches or paste PR # / URL' : 'Search branches'
        }
      />
      <BranchPickerList
        filteredBranches={controller.filteredBranches}
        localBranches={controller.localBranches}
        remoteBranches={controller.remoteBranches}
        selectedRef={target.selectedRef}
        navigation={{
          listId,
          activeIndex,
          onActiveIndexChange: (index) => setNavState({ query: controller.branchQuery, index }),
        }}
        extraActions={extraActions}
        onSelectRef={selectRef}
      />
      {target.isWorktreeBase && strip ? (
        <WorktreeTargetFooter
          checked={strip.startFromOrigin}
          onCheckedChange={strip.setStartFromOrigin}
          draftBranch={customBranch.value}
          branchInvalid={customBranch.invalid}
          onDraftBranchChange={customBranch.set}
          onCommitBranch={customBranch.commit}
          onClearBranch={customBranch.clear}
          showBranchInput={Boolean(strip.setCustomBranch)}
        />
      ) : null}
    </Popover>
  )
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

  return (
    <EditableRunTargetPopover
      strip={strip}
      controller={controller}
      target={target}
      onToast={onToast}
    />
  )
}
