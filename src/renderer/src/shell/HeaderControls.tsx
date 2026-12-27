import type { SessionId } from '@shared/types/brand'
import { activeShortcutRuleForCommand } from '@shared/utils/shortcut-rules'
import { LayoutList, SquareTerminal } from 'lucide-react'
import { PopOutSessionButton } from '@/features/session-pop-out'
import { usePreferencesStore } from '@/features/settings/state'
import { cn } from '@/shared/lib/cn'
import { projectName } from '@/shared/lib/format'
import {
  formatAriaShortcutBinding,
  formatShortcutBinding,
  usesAppleShortcuts,
} from '@/shared/lib/shortcut-display'
import { windowButtonsInset } from '@/shared/lib/window-buttons'
import { Button } from '@/shared/ui/Button'
import { HeaderSessionIdentity, type HeaderSessionIdentityValue } from './HeaderSessionIdentity'
import { HeaderSessionTitle } from './HeaderSessionTitle'
import { ShowSidebarButton } from './ShowSidebarButton'
import { useFullscreen } from './useFullscreen'

export { HeaderGitCapsule } from './HeaderGitCapsule'

interface HeaderLeftProps {
  readonly projectPath: string | null
  readonly sidebarOpen: boolean
  /** The selected Session, null for a new-session draft whose title cannot be renamed yet. */
  readonly sessionId: SessionId | null
  readonly title: string
  readonly sessionIdentity?: HeaderSessionIdentityValue
  readonly onToggleSidebar: () => void
}

interface TerminalButtonProps {
  readonly open: boolean
  readonly projectPath: string | null
  /** Why there is no terminal yet; a new Chat has its folder only after the first message. */
  readonly unavailableTitle?: string
  readonly onToggle: () => void
}

interface SessionSummaryButtonProps {
  readonly open: boolean
  readonly panelId: string
  readonly suppressed: boolean
  readonly onToggle: () => void
}

export function HeaderLeft({
  projectPath,
  sidebarOpen,
  sessionId,
  title,
  sessionIdentity,
  onToggleSidebar,
}: HeaderLeftProps) {
  const currentProjectName = projectName(projectPath)
  return (
    <div
      data-qa="header-identity"
      className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden whitespace-nowrap"
    >
      {!sidebarOpen && <HeaderShowSidebar onToggleSidebar={onToggleSidebar} />}

      <div className="min-w-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 items-center gap-1.5" data-qa="header-session-main">
          <HeaderSessionTitle key={String(sessionId)} sessionId={sessionId} title={title} />
          {/*
            A narrow header gives the title the room: the project, which the sidebar also names,
            goes with its "·", which was left alone before it once the title had shrunk to nothing.
          */}
          {projectPath ? (
            <span
              data-qa="header-session-project"
              className="no-drag flex min-w-0 max-w-36 shrink-0 items-center gap-1.5 text-xs text-text-tertiary @max-[640px]/header:hidden"
              title={currentProjectName}
            >
              <span aria-hidden="true" className="text-text-muted">
                ·
              </span>
              <span className="truncate">{currentProjectName}</span>
            </span>
          ) : null}
          <PopOutSessionButton sessionId={sessionId} />
        </div>
        {sessionIdentity ? <HeaderSessionIdentity sessionIdentity={sessionIdentity} /> : null}
      </div>
    </div>
  )
}

/**
 * Show sidebar in the chat header. With the sidebar hidden the header reaches the window's top
 * left, where macOS draws the window buttons, so the button starts clear of them: this margin and
 * the header's own 20px make the 80px the other bars keep (`windowButtonsInset`).
 */
function HeaderShowSidebar({ onToggleSidebar }: { readonly onToggleSidebar: () => void }) {
  const inset = windowButtonsInset(useFullscreen())
  return (
    <span data-qa="header-show-sidebar" className={cn('flex shrink-0', inset && 'ml-15')}>
      <ShowSidebarButton onToggleSidebar={onToggleSidebar} />
    </span>
  )
}

function terminalTitle(
  projectPath: string | null,
  unavailableTitle: string,
  terminalOpen: boolean,
  shortcut: ReturnType<
    typeof usePreferencesStore.getState
  >['settings']['shortcutBindings']['terminal.toggle'],
) {
  if (!projectPath) {
    return unavailableTitle
  }

  const action = terminalOpen ? 'Hide session terminal' : 'Open session terminal'
  return `${action} (${formatShortcutBinding(shortcut)})`
}

export function TerminalButton({
  open,
  projectPath,
  unavailableTitle = 'No project selected',
  onToggle,
}: TerminalButtonProps) {
  const shortcutRules = usePreferencesStore((state) => state.settings.shortcutRules)
  const shortcut =
    activeShortcutRuleForCommand(
      shortcutRules,
      'terminal.toggle',
      {
        terminalFocus: false,
        terminalOpen: open,
        previewFocus: false,
        previewOpen: document.querySelector('[data-browser-preview-panel]') !== null,
        modelPickerOpen: false,
      },
      usesAppleShortcuts(),
    )?.shortcut ?? null
  return (
    <Button
      variant={open ? 'subtle' : 'ghost'}
      size="none"
      radius="sm"
      aria-label={open ? 'Hide terminal' : 'Open terminal'}
      aria-keyshortcuts={formatAriaShortcutBinding(shortcut)}
      aria-expanded={open}
      onClick={onToggle}
      className={cn(
        'no-drag size-7',
        open && 'border border-border-light bg-bg-active text-text-primary',
        !projectPath && 'pointer-events-none opacity-30',
      )}
      disabled={!projectPath}
      title={terminalTitle(projectPath, unavailableTitle, open, shortcut)}
    >
      <SquareTerminal aria-hidden="true" className="size-3.5" />
    </Button>
  )
}

export function SessionSummaryButton({
  open,
  panelId,
  suppressed,
  onToggle,
}: SessionSummaryButtonProps) {
  const label = open ? 'Hide Session Summary' : 'Open Session Summary'
  const title = suppressed ? 'Session Summary is hidden while the side panel is open' : label
  return (
    <Button
      variant={open ? 'subtle' : 'ghost'}
      size="none"
      radius="sm"
      id={`${panelId}-toggle`}
      aria-pressed={open}
      aria-controls={panelId}
      aria-label={label}
      onClick={onToggle}
      disabled={suppressed}
      className={cn(
        'no-drag size-7 disabled:opacity-40',
        open && 'border border-border-light bg-bg-active text-text-primary',
      )}
      title={title}
    >
      <LayoutList aria-hidden="true" className="size-3.5" />
    </Button>
  )
}
