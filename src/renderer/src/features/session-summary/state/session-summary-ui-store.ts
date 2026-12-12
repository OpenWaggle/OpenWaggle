import { create } from 'zustand'

const PANEL_STORAGE_PREFIX = 'openwaggle:session-summary'

export interface SessionSummaryPanelContext {
  readonly available: boolean
  readonly autoHidden: boolean
  readonly rightSidebarOpen: boolean
}

export interface SessionSummaryPanelState extends SessionSummaryPanelContext {
  readonly expanded: boolean
  readonly forcedOpen: boolean
}

interface SessionSummaryUIState {
  readonly panels: Readonly<Record<string, SessionSummaryPanelState>>
  readonly toggleFocusTargetSessionId: string | null
  readonly syncPanel: (sessionId: string, context: SessionSummaryPanelContext) => void
  readonly closePanel: (sessionId: string) => void
  readonly dismissTransientPanel: (sessionId: string) => void
  readonly togglePanel: (sessionId: string) => void
  readonly requestToggleFocus: (sessionId: string) => void
  readonly clearToggleFocus: (sessionId: string) => void
}

function panelStorageKey(sessionId: string) {
  return `${PANEL_STORAGE_PREFIX}:${sessionId}:panel`
}

/** What storage holds for the Session's panel, or `null` when it holds nothing readable. */
function storedExpanded(sessionId: string) {
  if (typeof localStorage === 'undefined') return null
  try {
    const stored = localStorage.getItem(panelStorageKey(sessionId))
    return stored === null ? null : stored === 'true'
  } catch {
    return null
  }
}

function readExpanded(sessionId: string) {
  return storedExpanded(sessionId) ?? true
}

/**
 * Sessions whose last panel write failed: there memory, not storage, holds the user's choice, so
 * a read of the older stored value does not undo it.
 */
const unsavedPanels = new Set<string>()

function persistExpanded(sessionId: string, expanded: boolean) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(panelStorageKey(sessionId), String(expanded))
    unsavedPanels.delete(sessionId)
  } catch {
    // Persistence is optional. The in-memory preference still updates below.
    unsavedPanels.add(sessionId)
  }
}

/**
 * The panel as the user last left it, here or in the other window, a Session pop-out or the main
 * window. Read while rendering too, so a Session that returns with its Summary closed elsewhere
 * never paints it open for a frame.
 */
export function withStoredChoice(sessionId: string, panel: SessionSummaryPanelState) {
  if (unsavedPanels.has(sessionId)) return panel
  const stored = storedExpanded(sessionId)
  return stored === null || stored === panel.expanded ? panel : { ...panel, expanded: stored }
}

function createPanelState(sessionId: string, context: SessionSummaryPanelContext) {
  return {
    ...context,
    expanded: readExpanded(sessionId),
    forcedOpen: false,
  } satisfies SessionSummaryPanelState
}

function sameContext(current: SessionSummaryPanelState, context: SessionSummaryPanelContext) {
  return (
    current.available === context.available &&
    current.autoHidden === context.autoHidden &&
    current.rightSidebarOpen === context.rightSidebarOpen
  )
}

export function isSessionSummaryPanelVisible(
  panel: SessionSummaryPanelState | undefined,
  currentContext: SessionSummaryPanelContext | undefined = panel,
) {
  return Boolean(
    panel &&
    currentContext?.available &&
    !currentContext.rightSidebarOpen &&
    (currentContext.autoHidden ? panel.forcedOpen : panel.expanded),
  )
}

/**
 * Whether the Session's Summary shows, by the choice the user left in either window. Its header
 * toggles and the floating Browser preview read it so: from the store alone they showed the Summary
 * open for a frame when a Session returned with it closed elsewhere.
 */
export function isSessionSummaryPanelShown(
  sessionId: string,
  panel: SessionSummaryPanelState | undefined,
) {
  return panel !== undefined && isSessionSummaryPanelVisible(withStoredChoice(sessionId, panel))
}

export const useSessionSummaryUIStore = create<SessionSummaryUIState>((set, get) => ({
  panels: {},
  toggleFocusTargetSessionId: null,

  requestToggleFocus(sessionId) {
    set({ toggleFocusTargetSessionId: sessionId })
  },

  clearToggleFocus(sessionId) {
    set((state) =>
      state.toggleFocusTargetSessionId === sessionId ? { toggleFocusTargetSessionId: null } : state,
    )
  },

  syncPanel(sessionId, context) {
    set((state) => {
      const current = state.panels[sessionId]
      if (!current) {
        return { panels: { ...state.panels, [sessionId]: createPanelState(sessionId, context) } }
      }
      // Read again: the other window may have opened or closed it since this one showed the Session.
      const { expanded } = withStoredChoice(sessionId, current)
      if (sameContext(current, context) && current.expanded === expanded) return state
      return {
        panels: {
          ...state.panels,
          [sessionId]: {
            ...current,
            ...context,
            expanded,
            forcedOpen:
              context.available && context.autoHidden && current.autoHidden === context.autoHidden
                ? current.forcedOpen
                : false,
          },
        },
      }
    })
  },

  closePanel(sessionId) {
    const current = get().panels[sessionId]
    if (!current) return
    persistExpanded(sessionId, false)
    set((state) => ({
      panels: {
        ...state.panels,
        [sessionId]: { ...current, expanded: false, forcedOpen: false },
      },
    }))
  },

  dismissTransientPanel(sessionId) {
    const current = get().panels[sessionId]
    if (!current?.forcedOpen) return
    set((state) => ({
      panels: {
        ...state.panels,
        [sessionId]: { ...current, forcedOpen: false },
      },
    }))
  },

  togglePanel(sessionId) {
    const current = get().panels[sessionId]
    if (!current || current.rightSidebarOpen) return
    if (current.autoHidden) {
      set((state) => ({
        panels: {
          ...state.panels,
          [sessionId]: { ...current, forcedOpen: !current.forcedOpen },
        },
      }))
      return
    }
    if (current.expanded) {
      get().closePanel(sessionId)
      return
    }
    persistExpanded(sessionId, true)
    set((state) => ({
      panels: {
        ...state.panels,
        [sessionId]: {
          ...current,
          expanded: true,
          forcedOpen: false,
        },
      },
    }))
  },
}))
