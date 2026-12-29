import type { WorkspaceKind } from '@shared/types/git'
import { WORKSPACE_KINDS } from '@shared/types/git'
import { formatWorktreePathForDisplay } from '@shared/utils/worktree'
import { Check, ChevronDown, GitFork, History, Laptop } from 'lucide-react'
import { useState } from 'react'
import type { ReusableProjectWorktree } from '@/features/git/hooks/useProjectWorktrees'
import type { SessionContextRowState } from '@/features/git/hooks/useSessionContextRow'
import { Button } from '@/shared/ui/Button'
import {
  CONTEXT_MENU_TRIGGER_CLASS,
  DENSE_MENU_ITEM_CLASS,
  DOCK_MENU_POPOVER_CLASS,
  MENU_SECTION_LABEL_CLASS,
} from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'

const WORKSPACE_KIND_LABELS: Record<WorkspaceKind, string> = {
  local: 'Current checkout',
  worktree: 'New worktree',
}

const WORKSPACE_KIND_DESCRIPTIONS: Record<WorkspaceKind, string> = {
  local: 'Run in the checkout opened in OpenWaggle',
  worktree: 'Create an isolated checkout on first send',
}

const MAX_ADDITIONAL_WORKTREES = 4
const NOTICE_ACTION_CLASS =
  'shrink-0 whitespace-nowrap rounded-md border border-border px-1.5 py-0.5 text-xs text-text-secondary transition-colors hover:bg-bg-hover'

interface SessionContextRowProps {
  readonly strip: SessionContextRowState
}

function worktreeSubtitle(worktree: ReusableProjectWorktree) {
  const folder = formatWorktreePathForDisplay(worktree.path)
  return worktree.branch ? `${worktree.branch} · ${folder}` : folder
}

function activeTriggerLabel(strip: SessionContextRowState) {
  if (!strip.existingWorkspaceId) return WORKSPACE_KIND_LABELS[strip.workspaceKind]
  const previousId = strip.reusableWorktrees?.[0]?.workspaceId
  return strip.existingWorkspaceId === previousId ? 'Previous worktree' : 'Existing worktree'
}

function MissingWorktreeNotice({
  reason,
  strip,
}: {
  readonly reason: string
  readonly strip: SessionContextRowState
}) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-2 gap-y-1 py-0.5">
      <span className="text-error-text">{reason}</span>
      <Button
        variant="unstyled"
        type="button"
        onClick={() => void strip.recreateWorktree()}
        className={NOTICE_ACTION_CLASS}
      >
        Recreate worktree
      </Button>
      <Button
        variant="unstyled"
        type="button"
        onClick={strip.switchToLocalMode}
        className={NOTICE_ACTION_CLASS}
      >
        Use current checkout
      </Button>
    </div>
  )
}

function ReusableWorktreeMenuItems({
  reusableWorktrees,
  existingWorkspaceId,
  onSelect,
}: {
  readonly reusableWorktrees: readonly ReusableProjectWorktree[]
  readonly existingWorkspaceId: string | null | undefined
  readonly onSelect: (worktree: ReusableProjectWorktree) => void
}) {
  const previous = reusableWorktrees[0]
  if (!previous) return null
  const additional = reusableWorktrees.slice(1, 1 + MAX_ADDITIONAL_WORKTREES)
  const previousChecked = existingWorkspaceId === previous.workspaceId
  return (
    <>
      <Button
        aria-checked={previousChecked}
        className={DENSE_MENU_ITEM_CLASS}
        onClick={() => onSelect(previous)}
        role="menuitemradio"
        variant="unstyled"
      >
        <History aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
        <span className="flex min-w-0 flex-1 flex-col items-start">
          <span className="font-medium text-text-primary">Previous worktree</span>
          <span className="w-full truncate text-xs font-normal text-text-tertiary">
            {worktreeSubtitle(previous)}
          </span>
        </span>
        {previousChecked ? (
          <Check aria-hidden="true" className="size-4 shrink-0 text-accent" />
        ) : null}
      </Button>
      {additional.length > 0 ? (
        <div className="mt-1 border-t border-border pt-1">
          <div className={MENU_SECTION_LABEL_CLASS}>Existing worktrees</div>
          {additional.map((worktree) => {
            const checked = existingWorkspaceId === worktree.workspaceId
            return (
              <Button
                key={worktree.workspaceId}
                aria-checked={checked}
                className={DENSE_MENU_ITEM_CLASS}
                onClick={() => onSelect(worktree)}
                role="menuitemradio"
                variant="unstyled"
              >
                <GitFork aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
                <span className="flex min-w-0 flex-1 flex-col items-start">
                  <span className="w-full truncate font-medium text-text-primary">
                    {worktree.branch ?? formatWorktreePathForDisplay(worktree.path)}
                  </span>
                  <span className="w-full truncate text-xs font-normal text-text-tertiary">
                    {formatWorktreePathForDisplay(worktree.path)}
                  </span>
                </span>
                {checked ? (
                  <Check aria-hidden="true" className="size-4 shrink-0 text-accent" />
                ) : null}
              </Button>
            )
          })}
        </div>
      ) : null}
    </>
  )
}

function CarryUncommittedFooter({ strip }: { readonly strip: SessionContextRowState }) {
  const dirtyCount = strip.dirtyFileCount ?? 0
  if (
    strip.existingWorkspaceId ||
    strip.workspaceKind !== 'worktree' ||
    dirtyCount <= 0 ||
    !strip.setCarryUncommittedChanges
  ) {
    return null
  }
  return (
    <div className="mt-1 space-y-1 border-t border-border px-2.5 pb-1.5 pt-2 text-xs text-text-secondary">
      <div className="flex items-center justify-between gap-3">
        <span className="truncate font-medium">
          Carry {dirtyCount} uncommitted {dirtyCount === 1 ? 'change' : 'changes'}
        </span>
        <ToggleSwitch
          size="compact"
          checked={strip.carryUncommittedChanges === true}
          onCheckedChange={strip.setCarryUncommittedChanges}
          label="Carry uncommitted changes"
        />
      </div>
      {strip.carryUncommittedChanges ? (
        <p className="text-xs text-text-tertiary">Starts from current checkout HEAD.</p>
      ) : null}
    </div>
  )
}

export function SessionContextRow({ strip }: SessionContextRowProps) {
  const [open, setOpen] = useState(false)

  if (!strip.visible) return null

  if (strip.sendPlan.kind === 'worktree-missing') {
    return <MissingWorktreeNotice reason={strip.sendPlan.reason} strip={strip} />
  }

  if (!strip.editable) {
    const Icon = strip.workspaceKind === 'worktree' ? GitFork : Laptop
    return (
      <span
        className="flex min-w-0 items-center gap-2 text-text-secondary"
        title={`Workspace kind: ${WORKSPACE_KIND_LABELS[strip.workspaceKind]}`}
      >
        <Icon aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
        <span className="truncate">
          {strip.workspaceKind === 'worktree'
            ? 'Local worktree'
            : WORKSPACE_KIND_LABELS[strip.workspaceKind]}
        </span>
      </span>
    )
  }

  const triggerLabel = activeTriggerLabel(strip)
  const reusableWorktrees = strip.reusableWorktrees ?? []

  return (
    <div className="flex min-w-0 items-center gap-1.5 text-sm text-text-tertiary">
      <Popover
        className={DOCK_MENU_POPOVER_CLASS}
        onOpenChange={setOpen}
        open={open}
        placement="top-start"
        role="menu"
        trigger={({ toggle }) => {
          const Icon = strip.existingWorkspaceId
            ? History
            : strip.workspaceKind === 'worktree'
              ? GitFork
              : Laptop
          return (
            <Button
              aria-label={`Workspace kind: ${triggerLabel}`}
              className={CONTEXT_MENU_TRIGGER_CLASS}
              onClick={toggle}
              title={triggerLabel}
              variant="unstyled"
            >
              <Icon aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
              <span className="min-w-0 truncate @max-xl/session-dock:hidden">{triggerLabel}</span>
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-text-muted" />
            </Button>
          )
        }}
      >
        <div className={MENU_SECTION_LABEL_CLASS}>Workspace kind</div>
        {WORKSPACE_KINDS.map((mode) => {
          const Icon = mode === 'worktree' ? GitFork : Laptop
          const checked = !strip.existingWorkspaceId && mode === strip.workspaceKind
          return (
            <Button
              aria-checked={checked}
              className={DENSE_MENU_ITEM_CLASS}
              key={mode}
              onClick={() => {
                strip.setWorkspaceKind(mode)
                setOpen(false)
              }}
              role="menuitemradio"
              variant="unstyled"
            >
              <Icon aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
              <span className="flex min-w-0 flex-1 flex-col items-start">
                <span className="font-medium text-text-primary">{WORKSPACE_KIND_LABELS[mode]}</span>
                <span className="text-xs font-normal text-text-tertiary">
                  {WORKSPACE_KIND_DESCRIPTIONS[mode]}
                </span>
              </span>
              {checked ? (
                <Check aria-hidden="true" className="size-4 shrink-0 text-accent" />
              ) : null}
            </Button>
          )
        })}
        {strip.selectExistingWorktree && reusableWorktrees.length > 0 ? (
          <ReusableWorktreeMenuItems
            reusableWorktrees={reusableWorktrees}
            existingWorkspaceId={strip.existingWorkspaceId}
            onSelect={(worktree) => {
              strip.selectExistingWorktree?.(worktree)
              setOpen(false)
            }}
          />
        ) : null}
        <CarryUncommittedFooter strip={strip} />
      </Popover>

      {strip.sendPlan.kind === 'blocked' ? (
        <span role="alert" className="sr-only">
          {strip.sendPlan.reason}
        </span>
      ) : null}
    </div>
  )
}
