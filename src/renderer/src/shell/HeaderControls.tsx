import type { SessionId } from '@shared/types/brand'
import { activeShortcutRuleForCommand } from '@shared/utils/shortcut-rules'
import {
  ChevronDown,
  ChevronUp,
  GitCommitHorizontal,
  Hash,
  LayoutList,
  SquareTerminal,
} from 'lucide-react'
import { usePreferencesStore } from '@/features/settings/state'
import { cn } from '@/shared/lib/cn'
import {
  formatAriaShortcutBinding,
  formatShortcutBinding,
  usesAppleShortcuts,
} from '@/shared/lib/shortcut-display'
import { windowButtonsInset } from '@/shared/lib/window-buttons'
import { Button } from '@/shared/ui/Button'
import {
  HeaderSessionIdentity,
  type HeaderSessionIdentityValue,
  HeaderSessionPlace,
} from './HeaderSessionIdentity'
import { HeaderSessionTitle } from './HeaderSessionTitle'
import { ShowSidebarButton } from './ShowSidebarButton'
import { useFullscreen } from './useFullscreen'

export { DiffToggleButton } from './HeaderDiffToggleButton'

interface HeaderLeftProps {
  readonly activeBranchName: string | null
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

interface CommitButtonProps {
  readonly isCommitting: boolean
  readonly projectPath: string | null
  readonly onOpen: () => void
}

interface SessionSummaryButtonProps {
  readonly open: boolean
  readonly panelId: string
  readonly suppressed: boolean
  readonly onToggle: () => void
}

export function HeaderLeft({
  activeBranchName,
  projectPath,
  sidebarOpen,
  sessionId,
  title,
  sessionIdentity,
  onToggleSidebar,
}: HeaderLeftProps) {
  return (
    <div
      data-qa="header-identity"
      className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden whitespace-nowrap"
    >
      {!sidebarOpen && <HeaderShowSidebar onToggleSidebar={onToggleSidebar} />}

      <div className="min-w-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 items-center gap-2" data-qa="header-session-main">
          <Hash className="no-drag size-3.5 shrink-0 text-text-tertiary" />
          <HeaderSessionTitle key={String(sessionId)} sessionId={sessionId} title={title} />
          <HeaderSessionPlace branchName={activeBranchName} projectPath={projectPath} />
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
      variant="secondary"
      size="none"
      radius="sm"
      aria-label={open ? 'Hide terminal' : 'Open terminal'}
      aria-keyshortcuts={formatAriaShortcutBinding(shortcut)}
      aria-expanded={open}
      onClick={onToggle}
      className={cn(
        'no-drag h-7 gap-0.5 border-button-border px-1.5',
        !projectPath && 'pointer-events-none opacity-30',
      )}
      disabled={!projectPath}
      title={terminalTitle(projectPath, unavailableTitle, open, shortcut)}
    >
      <SquareTerminal className="size-3.5 text-text-secondary" />
      {open ? (
        <ChevronDown aria-hidden="true" className="size-3 text-text-tertiary" />
      ) : (
        <ChevronUp aria-hidden="true" className="size-3 text-text-tertiary" />
      )}
    </Button>
  )
}

export function CommitButton({ isCommitting, projectPath, onOpen }: CommitButtonProps) {
  const disabled = !projectPath || isCommitting

  return (
    <Button
      variant="primary"
      size="none"
      radius="sm"
      aria-label="Open commit dialog"
      onClick={onOpen}
      className={cn(
        'no-drag h-7 px-2.5 @max-[720px]/header:px-2',
        disabled && 'pointer-events-none opacity-40',
      )}
      disabled={disabled}
      title={projectPath ? 'Open commit dialog' : 'No project selected'}
    >
      <GitCommitHorizontal
        aria-hidden="true"
        className="hidden size-3.5 @max-[720px]/header:block"
      />
      <span className="text-sm font-semibold text-bg @max-[720px]/header:hidden">Commit</span>
      <span className="text-xs text-bg/50 @max-[720px]/header:hidden">&#x2228;</span>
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
      variant={open ? 'subtle' : 'secondary'}
      size="none"
      radius="sm"
      id={`${panelId}-toggle`}
      aria-pressed={open}
      aria-controls={panelId}
      aria-label={label}
      onClick={onToggle}
      disabled={suppressed}
      className="no-drag h-7 border-button-border px-2 disabled:opacity-40"
      title={title}
    >
      <LayoutList className="size-3.5 text-text-secondary" />
    </Button>
  )
}
