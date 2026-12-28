import type { SessionId } from '@shared/types/brand'
import type { useNavigate } from '@tanstack/react-router'
import { useChatStore } from '@/features/chat/state'
import { showWholeHive } from '@/features/hive-panel'
import {
  navigateKeepingRequestedPanel,
  ROUTE_PANEL_SEARCH_KEYS,
} from '@/shared/lib/session-switch-panel'
import {
  closeWorkspaceRightPanel,
  hasActiveWorkspaceRightPanel,
} from '@/shell/workspace-panel-actions'

const CLEARED_PANEL_SEARCH = Object.fromEntries(
  ROUTE_PANEL_SEARCH_KEYS.map((key) => [key, undefined]),
)

/**
 * Opens the target Session's Hive panel from a sidebar surface, matching `HivePanel.tsx` and
 * `useRightPanelController.ts`: resets any Hive filter, hides an open workspace panel for the
 * target Session, clears stale route panel search params, and marks the navigation so the target
 * Session's remembered panel does not overwrite `?panel=hive` (ADR 0043).
 */
export function openSessionHivePanel(
  navigate: ReturnType<typeof useNavigate>,
  sessionId: SessionId,
) {
  const ownerKey = String(sessionId)
  showWholeHive()
  if (hasActiveWorkspaceRightPanel(ownerKey)) {
    closeWorkspaceRightPanel(ownerKey)
  }
  useChatStore.getState().setActiveSession(sessionId)
  navigateKeepingRequestedPanel(() => {
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId: ownerKey },
      search: (previous) => ({
        ...previous,
        ...CLEARED_PANEL_SEARCH,
        panel: 'hive' as const,
      }),
    })
  })
}
