import { Edit3, FolderPlus, MessageSquarePlus, Settings } from 'lucide-react'
import { DEFAULT_SHORTCUT_BINDINGS } from '@shared/types/shortcuts'
import { usePreferencesStore } from '@/features/settings/state'
import { Button } from '@/shared/ui/Button'
import type { SidebarSessionSortMode } from '../lib/sidebar-sort'
import { SidebarActionRow } from './SidebarActionRow'
import { SidebarProjectsOptionsMenu } from './SidebarProjectsOptionsMenu'
import { type SidebarSearchFieldModel, SidebarSearchRow } from './SidebarSearchBox'
import {
  SidebarIconButton,
  type SidebarSectionFold,
  SidebarSectionHead,
} from './SidebarSectionHead'
import { SidebarDetailedRowsButton } from './SidebarSectionOptions'
import { SidebarUpdateButton } from './SidebarUpdateButton'

/**
 * The three action rows (ADR 0093, decision 10): New session, New chat and Search, each with its
 * keys. A new Chat belongs to no project (ADR 0076). New chat names the keys its command is bound
 * to now, as the command palette does, so a rebinding and Windows or Linux show the right ones.
 * Search becomes its field in place (`SidebarSearchRow`).
 */
export function SidebarPrimaryActions({
  onNewSession,
  onNewChat,
  search,
}: {
  readonly onNewSession: () => void
  readonly onNewChat: () => void
  readonly search: SidebarSearchFieldModel
}) {
  const bindings = usePreferencesStore((state) => state.settings.shortcutBindings)
  return (
    <div className="flex shrink-0 flex-col gap-px px-1.5 pt-0.5 pb-1.5">
      {/* Always the default Mod+N, spelled for the platform: it does not follow a rebinding. */}
      <SidebarActionRow
        label="New session"
        shortcut={DEFAULT_SHORTCUT_BINDINGS['chat.new']}
        icon={Edit3}
        onClick={onNewSession}
      />
      <SidebarActionRow
        label="New chat"
        shortcut={bindings['chats.new']}
        icon={MessageSquarePlus}
        onClick={onNewChat}
      />
      <SidebarSearchRow search={search} />
    </div>
  )
}

/**
 * The Projects heading, on the shared section-head primitive (ADR 0093, decision 16): "Detailed
 * rows", "Open project folder" and the Projects options menu, which holds the sort and the
 * Section order item. Always visible (decision 23).
 */
export function SidebarProjectsHeader({
  projectCount,
  fold,
  sortMenuOpen,
  sortMode,
  onOpenProject,
  onSetSortMenuOpen,
  onSetSortMode,
}: {
  readonly projectCount: number
  readonly fold: SidebarSectionFold
  readonly sortMenuOpen: boolean
  readonly sortMode: SidebarSessionSortMode
  readonly onOpenProject: () => void
  readonly onSetSortMenuOpen: (open: boolean) => void
  readonly onSetSortMode: (mode: SidebarSessionSortMode) => void
}) {
  return (
    <SidebarSectionHead label="Projects" count={projectCount} fold={fold}>
      <SidebarDetailedRowsButton section="projects" />
      <SidebarIconButton label="Open project folder" onClick={onOpenProject}>
        <FolderPlus className="size-3.5" />
      </SidebarIconButton>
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
