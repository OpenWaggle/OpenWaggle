import type { GitBranchInfo } from '@shared/types/git'
import { Check } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

interface BranchPickerListProps {
  readonly filteredBranches: readonly GitBranchInfo[]
  readonly localBranches: readonly GitBranchInfo[]
  readonly remoteBranches: readonly GitBranchInfo[]
  readonly selectedRef: string | null
  readonly onSelectRef: (branchName: string) => void
}

export function BranchPickerList({
  filteredBranches,
  localBranches,
  remoteBranches,
  selectedRef,
  onSelectRef,
}: BranchPickerListProps) {
  return (
    <div className="max-h-55 overflow-y-auto">
      {filteredBranches.length === 0 ? <BranchPickerEmptyState /> : null}
      {localBranches.length > 0 ? (
        <BranchPickerSection
          label="Local"
          branches={localBranches}
          selectedRef={selectedRef}
          onSelectRef={onSelectRef}
        />
      ) : null}
      {remoteBranches.length > 0 ? (
        <BranchPickerSection
          label="Remote"
          branches={remoteBranches}
          selectedRef={selectedRef}
          onSelectRef={onSelectRef}
        />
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
  readonly selectedRef: string | null
  readonly onSelectRef: (branchName: string) => void
}

function BranchPickerSection({
  label,
  branches,
  selectedRef,
  onSelectRef,
}: BranchPickerSectionProps) {
  return (
    <div>
      <div className="px-2.5 pb-1 pt-2 text-xs font-medium text-text-tertiary">{label}</div>
      {branches.map((branch) => (
        <RefRow
          key={branch.fullName}
          branch={branch}
          isSelected={branch.name === selectedRef}
          onSelectRef={onSelectRef}
        />
      ))}
    </div>
  )
}

interface RefRowProps {
  readonly branch: GitBranchInfo
  readonly isSelected: boolean
  readonly onSelectRef: (branchName: string) => void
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
function RefRow({ branch, isSelected, onSelectRef }: RefRowProps) {
  const badge = refBadge(branch)
  return (
    <Button
      variant="unstyled"
      type="button"
      onClick={() => onSelectRef(branch.name)}
      // Omitted rather than "false": aria-current="false" is spec-equivalent to
      // absent, but some screen readers announce "not current" on every row.
      aria-current={isSelected || undefined}
      className={cn(
        'flex min-h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-bg-hover',
        isSelected ? 'bg-bg-active text-text-primary' : 'text-text-secondary',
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
