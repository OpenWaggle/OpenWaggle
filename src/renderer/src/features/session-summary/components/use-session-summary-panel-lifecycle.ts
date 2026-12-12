import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useClickOutside } from '@/shared/hooks/useClickOutside'
import { useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import {
  isSessionSummaryPanelVisible,
  type SessionSummaryPanelState,
  useSessionSummaryUIStore,
  withStoredChoice,
} from '../state/session-summary-ui-store'
import { hasSummaryContent, type SessionSummaryHubInput } from './session-summary-hub-types'

const SUMMARY_STORAGE_PREFIX = 'openwaggle:session-summary'

function readExpanded(sessionId: string, key: string, fallback: boolean) {
  try {
    const stored = localStorage.getItem(`${SUMMARY_STORAGE_PREFIX}:${sessionId}:${key}`)
    return stored === null ? fallback : stored === 'true'
  } catch {
    return fallback
  }
}

export function usePersistedSummaryDisclosure(sessionId: string, key: string, fallback: boolean) {
  const [expanded, setExpanded] = useState(() => readExpanded(sessionId, key, fallback))
  const update = (next: boolean) => {
    setExpanded(next)
    try {
      localStorage.setItem(`${SUMMARY_STORAGE_PREFIX}:${sessionId}:${key}`, String(next))
    } catch {
      // The in-memory disclosure remains usable when storage is unavailable.
    }
  }
  return { expanded, setExpanded: update }
}

function useSyncSessionSummaryPanel(input: SessionSummaryHubInput, sessionId: string) {
  const syncPanel = useSessionSummaryUIStore((state) => state.syncPanel)
  const { session, autoHidden, rightSidebarOpen } = input
  const available = hasSummaryContent(input)
  useEffect(() => {
    if (!session) return
    syncPanel(sessionId, {
      available,
      autoHidden,
      rightSidebarOpen,
    })
  }, [autoHidden, available, rightSidebarOpen, session, sessionId, syncPanel])
}

function resolvePanelVisibility(
  input: SessionSummaryHubInput,
  panel: SessionSummaryPanelState | undefined,
  sessionId: string,
) {
  if (!panel) {
    return (
      hasSummaryContent(input) &&
      readExpanded(sessionId, 'panel', true) &&
      !input.autoHidden &&
      !input.rightSidebarOpen
    )
  }
  return isSessionSummaryPanelVisible(withStoredChoice(sessionId, panel), {
    available: hasSummaryContent(input),
    autoHidden: input.autoHidden,
    rightSidebarOpen: input.rightSidebarOpen,
  })
}

function useRestoreFocusWhenPanelHides(panelId: string, panelVisible: boolean) {
  const panelHadFocus = useRef(false)

  useLayoutEffect(() => {
    if (!panelVisible) return
    const panel = document.getElementById(panelId)
    if (!panel) return

    panelHadFocus.current = panel.contains(document.activeElement)
    const rememberPanelFocus = () => {
      panelHadFocus.current = true
    }
    panel.addEventListener('focusin', rememberPanelFocus)

    return () => {
      panel.removeEventListener('focusin', rememberPanelFocus)
      const activeElement = document.activeElement
      const focusNeedsRestoring =
        panelHadFocus.current &&
        (!activeElement || activeElement === document.body || panel.contains(activeElement))
      panelHadFocus.current = false
      if (!focusNeedsRestoring) return
      queueMicrotask(() => document.getElementById(`${panelId}-toggle`)?.focus())
    }
  }, [panelId, panelVisible])
}

function useDismissTransientPanel(input: {
  readonly panelId: string
  readonly sessionId: string
  readonly transient: boolean
}) {
  const dismissTransientPanel = useSessionSummaryUIStore((state) => state.dismissTransientPanel)

  useEscapeHotkey(() => dismissTransientPanel(input.sessionId), {
    enabled: input.transient,
    // Native modal dialogs own their Escape default. Cancelling it here would hide the
    // background Summary but leave the foreground image viewer or Git dialog open.
    shouldHandle: (event) =>
      !(event.target instanceof Element && event.target.closest('dialog[open]')),
  })

  /*
   * A transient panel is a popover the user opened over the transcript: a press outside it only
   * closes it, as for a menu (`useClickOutside`). Its toggle is outside too, and closes it the same.
   */
  const panelRef = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    panelRef.current = input.transient ? document.getElementById(input.panelId) : null
  }, [input.panelId, input.transient])
  useClickOutside(panelRef, () => dismissTransientPanel(input.sessionId), input.transient)
}

export function useSessionSummaryPanelLifecycle(input: SessionSummaryHubInput, sessionId: string) {
  const panelId = `session-summary-${sessionId}`
  const panelState = useSessionSummaryUIStore((state) => state.panels[sessionId])
  useSyncSessionSummaryPanel(input, sessionId)
  const visible = resolvePanelVisibility(input, panelState, sessionId)
  const transient = Boolean(visible && input.autoHidden && panelState?.forcedOpen)
  useRestoreFocusWhenPanelHides(panelId, visible)
  useDismissTransientPanel({ panelId, sessionId, transient })
  return { id: panelId, transient, visible }
}
