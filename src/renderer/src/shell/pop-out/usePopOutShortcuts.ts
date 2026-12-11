import type { SessionId } from '@shared/types/brand'
import type { ShortcutRules } from '@shared/types/shortcuts'
import { useRouter } from '@tanstack/react-router'
import { useMemo } from 'react'
import { focusPendingRequest } from '@/features/chat/lib'
import { handOffNewSession } from '@/features/chat/state'
import { returnPoppedOutSession } from '@/features/session-pop-out/lib'
import { copySessionLink } from '@/features/sessions/commands'
import { useSessionProjectPath } from '@/features/sessions/hooks'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import {
  type BuiltInShortcutHandlers,
  useUnifiedShortcutCapture,
} from '../useUnifiedShortcutCapture'

const logger = createRendererLogger('session-pop-out')

/** A command the pop-out has nothing for. Its rule is left out, so its key reaches the field. */
function nothingHere() {}

interface PopOutShortcutActions {
  readonly close: () => void
  readonly returnToApp: () => void
  readonly newSession: () => void
  readonly newChat: () => void
  readonly copyLink: () => void
}

/**
 * Every Shortcut command in a Session pop-out (`docs/specs/session-pop-out.md`, "Entry points and
 * shortcuts"), spelled out so a new command has to say what it does here. The pop-out has no
 * sidebar, terminal, right panel, diff, Browser preview, command palette or file picker.
 */
function popOutShortcutHandlers(actions: PopOutShortcutActions) {
  return {
    // `Mod+W` by default: closes through the controller, as the close button.
    'rightPanel.close': actions.close,
    'session.popOut': actions.returnToApp,
    'chat.new': actions.newSession,
    'chats.new': actions.newChat,
    'request.focus': focusPendingRequest,
    'session.copyLink': actions.copyLink,
    'commandPalette.toggle': nothingHere,
    'filePicker.toggle': nothingHere,
    'terminal.toggle': nothingHere,
    'terminal.new': nothingHere,
    'terminal.split': nothingHere,
    'terminal.splitVertical': nothingHere,
    'terminal.close': nothingHere,
    'rightPanel.toggle': nothingHere,
    'rightPanel.toggleMaximized': nothingHere,
    'rightPanel.allPanels': nothingHere,
    'rightPanel.projectActions': nothingHere,
    'rightPanel.scheduledTasks': nothingHere,
    'rightPanel.files': nothingHere,
    'rightPanel.resources': nothingHere,
    'rightPanel.hive': nothingHere,
    'sidebar.toggle': nothingHere,
    'diff.toggle': nothingHere,
    'preview.toggle': nothingHere,
    'preview.refresh': nothingHere,
    'preview.focusUrl': nothingHere,
    'preview.zoomIn': nothingHere,
    'preview.zoomOut': nothingHere,
    'preview.resetZoom': nothingHere,
    'sessionTree.toggle': nothingHere,
  } satisfies BuiltInShortcutHandlers
}

/** Stands in for the pop-out's own actions when only which commands act here matters. */
function actsHere() {}

/** The user's rules for the commands the pop-out acts on, in their order. */
export function popOutShortcutRules(rules: ShortcutRules) {
  const handlers = popOutShortcutHandlers({
    close: actsHere,
    returnToApp: actsHere,
    newSession: actsHere,
    newChat: actsHere,
    copyLink: actsHere,
  })
  return rules.filter((rule) => handlers[rule.command] !== nothingHere)
}

/**
 * The pop-out's keyboard: the same capture as the main window's, with the user's bindings, for the
 * commands above. A rebound `rightPanel.close` closes the pop-out on its new key; the window is
 * never closed by its page (`window.close()`), which the controller would not hold.
 */
export function usePopOutShortcuts(sessionId: SessionId) {
  const router = useRouter()
  const projectPath = useSessionProjectPath()
  const shortcutRules = usePreferencesStore((state) => state.settings.shortcutRules)
  const rules = useMemo(() => popOutShortcutRules(shortcutRules), [shortcutRules])
  useUnifiedShortcutCapture({
    actions: [],
    builtInRules: rules,
    handlers: popOutShortcutHandlers({
      close: () => {
        void api.closeSessionPopOut({ sessionId }).catch((error: unknown) => {
          logger.warn('Could not close the pop-out', { error: String(error) })
        })
      },
      returnToApp: () => {
        void returnPoppedOutSession(sessionId, router.state.resolvedLocation?.searchStr ?? '')
      },
      // A new session or Chat opens in the main window; this window keeps its Session.
      newSession: () => handOffNewSession(projectPath ?? null),
      newChat: () => handOffNewSession(null),
      copyLink: () => copySessionLink(String(sessionId)),
    }),
    onRunProjectAction: nothingHere,
    terminalOpen: false,
    browserPreview: false,
  })
}
