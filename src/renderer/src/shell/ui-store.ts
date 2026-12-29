import type { AgentErrorInfo } from '@shared/types/errors'
import { create, type StoreApi } from 'zustand'
import { isSidebarMobileViewport } from '@/shared/lib/sidebar-responsive'

const DELAY_MS = 3500
/** Long enough to reach a toast's button, such as Run now after saving an action. */
const ACTION_TOAST_DELAY_MS = 8_000
const FEEDBACK_COOLDOWN_MS = 60_000
export const CHAT_MIN_WIDTH = 420
export { EXTENSION_SIDE_PANEL_ROUTE_PANEL } from '@/shared/lib/route-panel-request'

export interface ExtensionRightSidebarPanel {
  readonly kind: 'extension-side-panel'
  readonly extensionId: string
  readonly sidePanelId: string
  readonly packagePath?: string
  readonly contentHash?: string
}

export type RightSidebarPanel =
  | 'diff'
  | 'change-request'
  | 'file'
  | 'resources'
  | 'session-tree'
  | 'hive'
  | ExtensionRightSidebarPanel
export type CommandSurface = 'commands' | 'files' | 'content' | null
export type ChatCommand = 'clone-session' | 'fork-session'
export type GitHubStarPromptPhase = 'hidden' | 'prompt' | 'starring' | 'thanked'

export interface ChatCommandRequest {
  readonly id: number
  readonly command: ChatCommand
}

export interface ToastData {
  message: string
  /** Visual variant — defaults to 'neutral'. */
  variant?: 'neutral' | 'success' | 'error'
  /** When set, the toast persists until manually dismissed. */
  persistent?: boolean
  /**
   * A close button on a toast that still dismisses itself: a notice stays 8 s over the top right
   * of the window, where an open inspector keeps its header buttons.
   */
  dismissible?: boolean
  /**
   * The message names paths in full, as written: a folder a deletion left on disk is named where
   * it is, never shortened against the open Session, which may be the one just deleted (#634).
   */
  literalPaths?: boolean
  /** Optional action shown as a clickable label. Supports a URL or an onClick callback. */
  action?: { label: string; url?: string; onClick?: () => void }
}

/**
 * The Settings tabs: preferences set once (ADR 0093). Places the person returns to are Sidebar
 * pages (`shared/lib/sidebar-pages.ts`); `/settings/<page>` redirects to `/pages/<page>`.
 */
export const SETTINGS_TABS = [
  'general',
  'notifications',
  'browser',
  'web-search',
  'actions',
  'shortcuts',
  'appearance',
  'permissions',
  'worktrees',
  'connections',
] as const

export type SettingsTab = (typeof SETTINGS_TABS)[number]

interface UIState {
  sidebarOpen: boolean
  sidebarMobileOpen: boolean
  terminalOpen: boolean
  activeView: 'chat' | 'settings'
  diffRefreshKey: number
  toastMessage: string | null
  toastData: ToastData | null
  slashCommandMenuOpen: boolean
  commandSurface: CommandSurface
  chatCommandRequest: ChatCommandRequest | null
  feedbackModalOpen: boolean
  newSessionModalOpen: boolean
  feedbackErrorContext: AgentErrorInfo | null
  feedbackCooldownActive: boolean
  githubStarPromptPhase: GitHubStarPromptPhase
  lastRightSidebarPanel: RightSidebarPanel
  resourceViewer: {
    readonly sessionId: string
    readonly resourceId: string
    readonly galleryResourceIds?: readonly string[]
    /** Position is needed when one message uses the same deduplicated image more than once. */
    readonly galleryIndex?: number
    readonly galleryTitles?: readonly string[]
  } | null
  workspaceTreeOpen: boolean

  toggleSidebar: () => void
  setSidebarOpen: (open: boolean) => void
  setSidebarMobileOpen: (open: boolean) => void
  openSidebar: () => void
  toggleTerminal: () => void
  setActiveView: (view: 'chat' | 'settings') => void
  bumpDiffRefreshKey: () => void
  closeTerminal: () => void
  showToast: (message: string, variant?: ToastData['variant']) => void
  showPersistentToast: (data: ToastData) => void
  /** A toast with one button that still dismisses itself. */
  showActionToast: (data: ToastData) => void
  /** A neutral toast that stays as long as an action toast, for a word about a write that is easy to miss. */
  showNoticeToast: (message: string) => void
  clearToast: () => void
  openSlashCommandMenu: () => void
  closeSlashCommandMenu: () => void
  openCommandSurface: (surface: Exclude<CommandSurface, null>) => void
  closeCommandSurface: () => void
  requestChatCommand: (command: ChatCommand) => void
  clearChatCommandRequest: (id: number) => void
  openFeedbackModal: (errorContext?: AgentErrorInfo) => void
  closeFeedbackModal: () => void
  openNewSessionModal: () => void
  closeNewSessionModal: () => void
  startFeedbackCooldown: () => void
  setGitHubStarPromptPhase: (phase: GitHubStarPromptPhase) => void
  setLastRightSidebarPanel: (panel: RightSidebarPanel) => void
  openResourceViewer: (
    sessionId: string,
    resourceId: string,
    galleryResourceIds?: readonly string[],
    galleryIndex?: number,
    galleryTitles?: readonly string[],
  ) => void
  closeResourceViewer: () => void
  toggleWorkspaceTree: () => void
}

let toastTimer: ReturnType<typeof setTimeout> | null = null
let feedbackCooldownTimer: ReturnType<typeof setTimeout> | null = null
let nextChatCommandRequestId = 1

function showTimedToast(set: StoreApi<UIState>['setState'], data: ToastData, delayMs: number) {
  if (toastTimer) clearTimeout(toastTimer)
  set({ toastMessage: data.message, toastData: data })
  toastTimer = setTimeout(() => {
    toastTimer = null
    set({ toastMessage: null, toastData: null })
  }, delayMs)
}

function createSidebarActions(
  set: StoreApi<UIState>['setState'],
  get: StoreApi<UIState>['getState'],
) {
  return {
    toggleSidebar() {
      if (isSidebarMobileViewport()) {
        set({ sidebarMobileOpen: !get().sidebarMobileOpen })
        return
      }
      set({ sidebarOpen: !get().sidebarOpen })
    },

    setSidebarOpen(open: boolean) {
      if (get().sidebarOpen !== open) set({ sidebarOpen: open })
    },

    setSidebarMobileOpen(open: boolean) {
      if (get().sidebarMobileOpen !== open) set({ sidebarMobileOpen: open })
    },

    openSidebar() {
      if (isSidebarMobileViewport()) {
        if (!get().sidebarMobileOpen) set({ sidebarMobileOpen: true })
        return
      }
      if (!get().sidebarOpen) set({ sidebarOpen: true })
    },
  }
}

const INITIAL_UI_STATE = {
  sidebarOpen: true,
  sidebarMobileOpen: false,
  terminalOpen: false,
  activeView: 'chat' as const,
  diffRefreshKey: 0,
  toastMessage: null,
  toastData: null,
  slashCommandMenuOpen: false,
  commandSurface: null,
  chatCommandRequest: null,
  feedbackModalOpen: false,
  newSessionModalOpen: false,
  feedbackErrorContext: null,
  feedbackCooldownActive: false,
  githubStarPromptPhase: 'hidden' as const,
  lastRightSidebarPanel: 'diff' as const,
  resourceViewer: null,
  workspaceTreeOpen: true,
}

export const useUIStore = create<UIState>((set, get) => ({
  ...INITIAL_UI_STATE,

  ...createSidebarActions(set, get),

  toggleTerminal() {
    set({ terminalOpen: !get().terminalOpen })
  },

  setActiveView(view) {
    set({ activeView: view })
  },

  bumpDiffRefreshKey() {
    set((state) => ({ diffRefreshKey: state.diffRefreshKey + 1 }))
  },

  closeTerminal() {
    set({ terminalOpen: false })
  },

  showToast(message, variant = 'neutral') {
    showTimedToast(set, { message, variant }, DELAY_MS)
  },

  showActionToast(data) {
    showTimedToast(set, data, ACTION_TOAST_DELAY_MS)
  },

  showNoticeToast(message) {
    showTimedToast(set, { message, variant: 'neutral', dismissible: true }, ACTION_TOAST_DELAY_MS)
  },

  showPersistentToast(data) {
    if (toastTimer) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
    set({ toastMessage: data.message, toastData: data })
  },

  clearToast() {
    if (toastTimer) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
    set({ toastMessage: null, toastData: null })
  },

  openSlashCommandMenu() {
    if (!get().slashCommandMenuOpen) set({ slashCommandMenuOpen: true })
  },

  closeSlashCommandMenu() {
    if (get().slashCommandMenuOpen) set({ slashCommandMenuOpen: false })
  },

  openCommandSurface(surface) {
    set({ commandSurface: surface })
  },

  closeCommandSurface() {
    if (get().commandSurface !== null) set({ commandSurface: null })
  },

  requestChatCommand(command) {
    set({ chatCommandRequest: { id: nextChatCommandRequestId, command } })
    nextChatCommandRequestId += 1
  },

  clearChatCommandRequest(id) {
    if (get().chatCommandRequest?.id === id) set({ chatCommandRequest: null })
  },

  openFeedbackModal(errorContext) {
    set({ feedbackModalOpen: true, feedbackErrorContext: errorContext ?? null })
  },

  closeFeedbackModal() {
    set({ feedbackModalOpen: false, feedbackErrorContext: null })
  },

  openNewSessionModal() {
    set({ newSessionModalOpen: true, commandSurface: null })
  },

  closeNewSessionModal() {
    if (get().newSessionModalOpen) set({ newSessionModalOpen: false })
  },

  startFeedbackCooldown() {
    if (feedbackCooldownTimer) clearTimeout(feedbackCooldownTimer)
    set({ feedbackCooldownActive: true })
    feedbackCooldownTimer = setTimeout(() => {
      feedbackCooldownTimer = null
      set({ feedbackCooldownActive: false })
    }, FEEDBACK_COOLDOWN_MS)
  },

  setGitHubStarPromptPhase(phase) {
    set({ githubStarPromptPhase: phase })
  },

  setLastRightSidebarPanel(panel) {
    set({ lastRightSidebarPanel: panel })
  },

  openResourceViewer(sessionId, resourceId, galleryResourceIds, galleryIndex, galleryTitles) {
    set({
      resourceViewer: galleryResourceIds
        ? {
            sessionId,
            resourceId,
            galleryResourceIds,
            ...(galleryIndex === undefined ? {} : { galleryIndex }),
            ...(galleryTitles === undefined ? {} : { galleryTitles }),
          }
        : { sessionId, resourceId },
    })
  },

  closeResourceViewer() {
    set({ resourceViewer: null })
  },

  toggleWorkspaceTree() {
    set({ workspaceTreeOpen: !get().workspaceTreeOpen })
  },
}))

// Sync timer cleanup when toastMessage is cleared externally (e.g. direct setState in tests)
useUIStore.subscribe((state, prev) => {
  if (prev.toastMessage !== null && state.toastMessage === null && toastTimer) {
    clearTimeout(toastTimer)
    toastTimer = null
  }
})
