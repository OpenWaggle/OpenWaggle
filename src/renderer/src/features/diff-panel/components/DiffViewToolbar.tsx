import type { DiffView } from '@shared/types/settings'
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  FileCode2,
  FlaskConicalOff,
  Rows3,
  Space,
  WrapText,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/shared/ui/Button'
import type { DiffViewOptions } from './DiffCodeView'

interface DiffViewToolbarProps {
  readonly viewOptions: DiffViewOptions
  readonly onSetDiffView: (view: DiffView) => void
  readonly onToggleWrapLines: () => void
  readonly hideWhitespace?: boolean
  readonly onToggleHideWhitespace?: () => void
  readonly hideTests?: boolean
  readonly onToggleHideTests?: () => void
  readonly singleFileMode?: boolean
  readonly onToggleSingleFileMode?: () => void
  readonly allCollapsed?: boolean
  readonly onToggleCollapseAll?: () => void
}

const TOGGLE_CLASS = 'flex size-6 items-center justify-center rounded-md border transition-colors'

function toggleClassName(active: boolean) {
  return active
    ? `${TOGGLE_CLASS} border-accent bg-diff-stage-bg text-accent`
    : `${TOGGLE_CLASS} border-transparent text-text-tertiary hover:bg-bg-hover hover:text-text-primary`
}

function ToolbarIconToggle({
  active,
  label,
  title,
  onClick,
  icon,
}: {
  readonly active: boolean
  readonly label: string
  readonly title?: string
  readonly onClick: () => void
  readonly icon: ReactNode
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={title ?? label}
      className={toggleClassName(active)}
    >
      {icon}
    </Button>
  )
}

function DiffFilterToggles({
  hideWhitespace = false,
  onToggleHideWhitespace,
  hideTests = false,
  onToggleHideTests,
  singleFileMode = false,
  onToggleSingleFileMode,
  allCollapsed = false,
  onToggleCollapseAll,
}: Omit<DiffViewToolbarProps, 'viewOptions' | 'onSetDiffView' | 'onToggleWrapLines'>) {
  const CollapseIcon = allCollapsed ? ChevronsUpDown : ChevronsDownUp
  return (
    <>
      {onToggleHideWhitespace ? (
        <ToolbarIconToggle
          active={hideWhitespace}
          label={hideWhitespace ? 'Show whitespace changes' : 'Hide whitespace changes'}
          onClick={onToggleHideWhitespace}
          icon={<Space className="size-3.5" aria-hidden="true" />}
        />
      ) : null}
      {onToggleHideTests ? (
        <ToolbarIconToggle
          active={hideTests}
          label={hideTests ? 'Show test files' : 'Hide test files'}
          onClick={onToggleHideTests}
          icon={<FlaskConicalOff className="size-3.5" aria-hidden="true" />}
        />
      ) : null}
      {onToggleSingleFileMode ? (
        <ToolbarIconToggle
          active={singleFileMode}
          label={singleFileMode ? 'Show all files' : 'Show one file at a time'}
          title={singleFileMode ? 'Show all files' : 'Single file view'}
          onClick={onToggleSingleFileMode}
          icon={<FileCode2 className="size-3.5" aria-hidden="true" />}
        />
      ) : null}
      {onToggleCollapseAll ? (
        <ToolbarIconToggle
          active={allCollapsed}
          label={allCollapsed ? 'Expand all files' : 'Collapse all files'}
          onClick={onToggleCollapseAll}
          icon={<CollapseIcon className="size-3.5" aria-hidden="true" />}
        />
      ) : null}
    </>
  )
}

/**
 * View and filter controls for the diff. Layout and wrap write through to persisted settings;
 * filter and collapse controls scope to the active review surface.
 */
export function DiffViewToolbar({
  viewOptions,
  onSetDiffView,
  onToggleWrapLines,
  ...filterProps
}: DiffViewToolbarProps) {
  const isSplit = viewOptions.diffView === 'split'
  return (
    <div className="flex items-center gap-1">
      <DiffFilterToggles {...filterProps} />
      <ToolbarIconToggle
        active={viewOptions.wrapLines}
        label={viewOptions.wrapLines ? 'Disable line wrapping' : 'Enable line wrapping'}
        onClick={onToggleWrapLines}
        icon={<WrapText className="size-3.5" aria-hidden="true" />}
      />
      <ToolbarIconToggle
        active={isSplit}
        label={isSplit ? 'Switch to unified view' : 'Switch to split view'}
        onClick={() => onSetDiffView(isSplit ? 'unified' : 'split')}
        icon={
          isSplit ? (
            <Columns2 className="size-3.5" aria-hidden="true" />
          ) : (
            <Rows3 className="size-3.5" aria-hidden="true" />
          )
        }
      />
    </div>
  )
}
