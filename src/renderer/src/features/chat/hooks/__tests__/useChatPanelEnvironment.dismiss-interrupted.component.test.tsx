import { SessionBranchId, SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useHostLostRunStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { useChatPanelEnvironment } from '../useChatPanelEnvironment'

const SESSION = SessionId('session-lost')
const BRANCH = SessionBranchId('branch-lost-on')

const ipc = vi.hoisted(() => ({
  dismissInterruptedSessionRun: vi.fn(async () => undefined),
  getGitStatus: vi.fn(async () => null),
  listGitBranches: vi.fn(async () => ({ currentBranch: 'main', branches: [] })),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

const rendered: { environment: ReturnType<typeof useChatPanelEnvironment> | null } = {
  environment: null,
}

function EnvironmentProbe() {
  const environment = useChatPanelEnvironment()
  useEffect(() => {
    rendered.environment = environment
  })
  return null
}

beforeEach(() => {
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: DEFAULT_SETTINGS,
    isLoaded: true,
  })
  useChatStore.setState({ activeSessionId: SESSION, draftSession: null })
  useHostLostRunStore.setState({ dismissedBranches: new Map() })
})

/*
 * Review 3 of #663: Dismiss deletes the Host's record, the only place that named the branch of a
 * Run lost with its Host, so the window keeps it for that branch's turn header.
 */
it('keeps the branch of the interrupted Run whose card the person dismissed', async () => {
  await renderInMemoryRouter(
    <QueryClientProvider client={new QueryClient()}>
      <EnvironmentProbe />
    </QueryClientProvider>,
    `/sessions/${SESSION}`,
  )
  const { environment } = rendered
  if (environment === null) throw new Error('The environment did not render')

  await act(async () => environment.handleDismissInterruptedRun('run-1', BRANCH))

  expect(ipc.dismissInterruptedSessionRun).toHaveBeenCalledExactlyOnceWith(SESSION, 'run-1')
  expect(useHostLostRunStore.getState().dismissedBranches).toEqual(new Map([[SESSION, BRANCH]]))
})
