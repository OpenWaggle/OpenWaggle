import { DEFAULT_SHORTCUT_BINDINGS } from '@shared/types/shortcuts'
import { FolderPlus, Settings, SquarePen } from 'lucide-react'
import { formatShortcutBinding } from '@/shared/lib/shortcut-display'
import { Button } from '@/shared/ui/Button'
import type { SidebarSessionSortMode } from '../lib/sidebar-sort'
import { closeMobileSidebarSheet } from '../lib/sidebar-width'
import { SidebarProjectsOptionsMenu } from './SidebarProjectsOptionsMenu'
import { type SidebarSearchFieldModel, SidebarSearchInput } from './SidebarSearchBox'
import { type SidebarSectionFold, SidebarSectionHead } from './SidebarSectionHead'
import { SidebarDetailedRowsButton } from './SidebarSectionOptions'
import { SidebarUpdateButton } from './SidebarUpdateButton'

/**
 * Single-line toolbar below Pages and above the session lists: Search combobox, New session
 * (opens the project picker modal; Shift+click starts directly in the current project), and
 * Open project folder.
 */
export function SidebarToolbar({
  search,
  onNewSession,
  onOpenProject,
}: {
  readonly search: SidebarSearchFieldModel
  readonly onNewSession: (event: React.MouseEvent<HTMLButtonElement>) => void
  readonly onOpenProject: () => void
}) {
  const newSessionShortcut = formatShortcutBinding(DEFAULT_SHORTCUT_BINDINGS['chat.new'])
  return (
    <div
      data-qa="sidebar-toolbar"
      className="no-drag flex h-11 shrink-0 items-center gap-1 bg-bg-secondary px-2"
    >
      <SidebarSearchInput search={search} />
      <Button
        variant="unstyled"
        type="button"
        aria-label="New session"
        title={`New session (${newSessionShortcut}) · Shift+click for current project`}
        data-qa="sidebar-new-session"
        onClick={(event) => {
          closeMobileSidebarSheet()
          onNewSession(event)
        }}
        className="grid size-7.5 flex-none place-items-center rounded-md border border-accent/30 bg-accent-fill/15 text-accent transition-colors hover:bg-accent-fill/25"
      >
        <SquarePen aria-hidden="true" className="size-3.5" />
      </Button>
      <Button
        variant="unstyled"
        type="button"
        aria-label="Open project folder"
        title="Open project folder"
        data-qa="sidebar-add-project"
        onClick={() => {
          closeMobileSidebarSheet()
          onOpenProject()
        }}
        className="grid size-7.5 flex-none place-items-center rounded-md text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary"
      >
        <FolderPlus aria-hidden="true" className="size-3.5" />
      </Button>
    </div>
  )
}

/**
 * The Projects heading: Row display options and the Projects options menu (Sort + Section order).
 * Open project folder moved to `SidebarToolbar` next to New session so it is not duplicated.
 */
export function SidebarProjectsHeader({
  projectCount,
  fold,
  sortMenuOpen,
  sortMode,
  onSetSortMenuOpen,
  onSetSortMode,
}: {
  readonly projectCount: number
  readonly fold: SidebarSectionFold
  readonly sortMenuOpen: boolean
  readonly sortMode: SidebarSessionSortMode
  readonly onSetSortMenuOpen: (open: boolean) => void
  readonly onSetSortMode: (mode: SidebarSessionSortMode) => void
}) {
  return (
    <SidebarSectionHead label="Projects" count={projectCount} fold={fold}>
      <SidebarDetailedRowsButton section="projects" />
      <SidebarProjectsOptionsMenu
        open={sortMenuOpen}
        sortMode={sortMode}
        onSetOpen={onSetSortMenuOpen}
        onSetSortMode={onSetSortMode}
      />
    </SidebarSectionHead>
  )
}

/**
 * The footer, on the prototype's metrics: a top border, a 6px gutter, and a 30px row at 12px.
 *
 * The gear icon is deliberately the app's existing one. The prototype swapped in a different
 * glyph and the maintainer asked to keep this.
 *
 * Usage & Cost left the footer for a row in Pages (ADR 0093). The update button follows the
 * full-width Settings row whenever there is an update to show (downloading, ready, waiting,
 * failed or installing), at a fixed size so it never pushes the Settings label.
 */
export function SidebarSettingsButton({ onOpenSettings }: { readonly onOpenSettings: () => void }) {
  return (
    <div className="no-drag flex shrink-0 items-center gap-0.5 border-t border-border px-1.5 py-1">
      <Button
        variant="row"
        size="none"
        radius="md"
        aria-label="Settings"
        data-qa="sidebar-settings"
        onClick={onOpenSettings}
        className="flex h-7.5 min-w-0 flex-1 gap-2 px-2 font-normal text-xs text-text-tertiary"
      >
        <Settings className="size-3.5 shrink-0" />
        <span>Settings</span>
      </Button>
      <SidebarUpdateButton />
    </div>
  )
}
