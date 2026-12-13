import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionSummaryUIStore } from '../../state/session-summary-ui-store'
import type { SessionSummaryHubInput } from '../session-summary-hub-types'
import { useSessionSummaryPanelLifecycle } from '../use-session-summary-panel-lifecycle'

const SESSION: SessionDetail = {
  id: SessionId('session-a'),
  title: 'Returned from a pop-out',
  projectPath: null,
  messages: [],
  createdAt: 1000,
  updatedAt: 1000,
}

const INPUT: SessionSummaryHubInput = {
  session: SESSION,
  messageCount: 1,
  autoHidden: false,
  rightSidebarOpen: false,
  onOpenDiff: vi.fn(),
  onOpenResources: vi.fn(),
  extensionRegistry: null,
  extensionProjectPaths: [],
}

describe('the Session Summary panel of a Session that returns from a pop-out', () => {
  beforeEach(() => {
    localStorage.clear()
    useSessionSummaryUIStore.setState({ panels: {}, toggleFocusTargetSessionId: null })
  })

  // The panel this window remembered open showed for a frame, with its entrance animation, before
  // the sync closed it.
  it('never renders open when the pop-out closed it', () => {
    useSessionSummaryUIStore.getState().syncPanel('session-a', {
      available: true,
      autoHidden: false,
      rightSidebarOpen: false,
    })
    localStorage.setItem('openwaggle:session-summary:session-a:panel', 'false')
    const seen: boolean[] = []

    renderHook(() => {
      const panel = useSessionSummaryPanelLifecycle(INPUT, 'session-a')
      seen.push(panel.visible)
      return panel
    })

    expect(seen).not.toContain(true)
  })
})
