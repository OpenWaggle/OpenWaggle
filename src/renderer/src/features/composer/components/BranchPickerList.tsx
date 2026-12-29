import type { GitBranchInfo } from '@shared/types/git'
import { Check, GitBranchPlus, GitPullRequest } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

export interface BranchPickerExtraAction {
  readonly id: string
  readonly kind: 'branch' | 'change-request'
  readonly label: string
  readonly onSelect: () => void
}

export interface BranchPickerNavigation {
  readonly listId: string
  readonly activeIndex: number
  readonly onActiveIndexChange: (index: number) => void
}

interface BranchPickerListProps {
  readonly filteredBranches: readonly GitBranchInfo[]
  readonly localBranches: readonly GitBranchInfo[]
  readonly remoteBranches: readonly GitBranchInfo[]
  readonly selectedRef: string | null
  readonly onSelectRef: (branchName: string) => void
  readonly navigation?: BranchPickerNavigation
  readonly extraActions?: readonly BranchPickerExtraAction[]
}

export function branchOptionId(listId: string | undefined, index: number) {
  return listId ? `${listId}-option-${String(index)}` : undefined
}

export function BranchPickerList({
  filteredBranches,
  localBranches,
  remoteBranches,
  selectedRef,
  onSelectRef,
  navigation,
  extraActions = [],
}: BranchPickerListProps) {
  const listId = navigation?.listId
  const activeIndex = navigation?.activeIndex ?? -1
  const onActiveIndexChange = navigation?.onActiveIndexChange
  const containerRef = useRef<HTMLDivElement>(null)
  const localCount = localBranches.length
  const totalBranchCount = localCount + remoteBranches.length

  useEffect(() => {
    if (activeIndex < 0 || !listId) return
    const targetId = branchOptionId(listId, activeIndex)
    if (!targetId) return
    const activeEl = containerRef.current?.querySelector<HTMLElement>(
      `[id="${CSS.escape(targetId)}"]`,
    )
    if (typeof activeEl?.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex, listId])

  return (
    <div
      ref={containerRef}
      id={listId}
      role="listbox"
      aria-label="Branches"
      className="max-h-55 overflow-y-auto"
    >
      {filteredBranches.length === 0 && extraActions.length === 0 ? (
        <BranchPickerEmptyState />
      ) : null}
      {localBranches.length > 0 ? (
        <BranchPickerSection
          label="Local"
          branches={localBranches}
          indexOffset={0}
          listId={listId}
          activeIndex={activeIndex}
          selectedRef={selectedRef}
          onSelectRef={onSelectRef}
          onActiveIndexChange={onActiveIndexChange}
        />
      ) : null}
      {remoteBranches.length > 0 ? (
        <BranchPickerSection
          label="Remote"
          branches={remoteBranches}
          indexOffset={localCount}
          listId={listId}
          activeIndex={activeIndex}
          selectedRef={selectedRef}
          onSelectRef={onSelectRef}
          onActiveIndexChange={onActiveIndexChange}
        />
      ) : null}
      {extraActions.length > 0 ? (
        <div className={totalBranchCount > 0 ? 'mt-1 border-t border-border pt-1' : ''}>
          {extraActions.map((action, offset) => {
            const index = totalBranchCount + offset
            const isActive = index === activeIndex
            const Icon = action.kind === 'change-request' ? GitPullRequest : GitBranchPlus
            return (
              <Button
                key={action.id}
                id={branchOptionId(listId, index)}
                role="option"
                aria-selected={isActive}
                variant="unstyled"
                type="button"
                onClick={action.onSelect}
                onMouseMove={() => onActiveIndexChange?.(index)}
                className={cn(
                  'flex min-h-8 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-bg-hover',
                  isActive ? 'bg-bg-hover text-text-primary' : 'text-text-secondary',
                )}
              >
                <Icon aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
                <span className="min-w-0 flex-1 truncate">{action.label}</span>
              </Button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

function BranchPickerEmptyState() {
  return <div className="px-2.5 py-2 text-xs text-text-tertiary">No branches found.</div>
}

interface BranchPickerSectionProps {
  readonly label: string
  readonly branches: readonly GitBranchInfo[]
  readonly indexOffset: number
  readonly listId: string | undefined
  readonly activeIndex: number
  readonly selectedRef: string | null
  readonly onSelectRef: (branchName: string) => void
  readonly onActiveIndexChange: ((index: number) => void) | undefined
}

function BranchPickerSection({
  label,
  branches,
  indexOffset,
  listId,
  activeIndex,
  selectedRef,
  onSelectRef,
  onActiveIndexChange,
}: BranchPickerSectionProps) {
  return (
    <div>
      <div className="px-2.5 pb-1 pt-2 text-xs font-medium text-text-tertiary">{label}</div>
      {branches.map((branch, offset) => {
        const index = indexOffset + offset
        return (
          <RefRow
            key={branch.fullName}
            optionId={branchOptionId(listId, index)}
            branch={branch}
            isSelected={branch.name === selectedRef}
            isActive={index === activeIndex}
            onSelectRef={onSelectRef}
            onHover={() => onActiveIndexChange?.(index)}
          />
        )
      })}
    </div>
  )
}

interface RefRowProps {
  readonly optionId: string | undefined
  readonly branch: GitBranchInfo
  readonly isSelected: boolean
  readonly isActive: boolean
  readonly onSelectRef: (branchName: string) => void
  readonly onHover: () => void
}

function refBadge(branch: GitBranchInfo) {
  if (branch.isDefault) return { label: 'default', prominent: true } as const
  if (branch.isCurrent) return { label: 'current', prominent: false } as const
  if (branch.worktreePath) return { label: 'worktree', prominent: false } as const
  if (branch.isRemote) return { label: 'remote', prominent: false } as const
  return null
}

/**
 * Selection is marked against the resolved run target, not against
 * `branch.isCurrent`: in worktree mode the run starts from the chosen base ref,
 * which is usually not the checked-out branch.
 */
function RefRow({ optionId, branch, isSelected, isActive, onSelectRef, onHover }: RefRowProps) {
  const badge = refBadge(branch)
  return (
    <Button
      id={optionId}
      role="option"
      aria-selected={isSelected}
      variant="unstyled"
      type="button"
      onClick={() => onSelectRef(branch.name)}
      onMouseMove={onHover}
      // Omitted rather than "false": aria-current="false" is spec-equivalent to
      // absent, but some screen readers announce "not current" on every row.
      aria-current={isSelected || undefined}
      className={cn(
        'flex min-h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-bg-hover',
        isSelected
          ? 'bg-bg-active text-text-primary'
          : isActive
            ? 'bg-bg-hover text-text-primary'
            : 'text-text-secondary',
      )}
    >
      <span className="min-w-0 flex-1 truncate">{branch.name}</span>
      <span className="flex shrink-0 items-center gap-1.5">
        {badge ? (
          <span
            className={cn(
              'rounded-full border px-1.5 py-0.5 text-xs leading-none',
              badge.prominent
                ? 'border-border-light bg-bg-tertiary font-medium text-text-secondary'
                : 'border-border bg-bg-tertiary text-text-tertiary',
            )}
          >
            {badge.label}
          </span>
        ) : null}
        {isSelected ? <Check aria-hidden="true" className="size-3.5 shrink-0 text-accent" /> : null}
      </span>
    </Button>
  )
}
