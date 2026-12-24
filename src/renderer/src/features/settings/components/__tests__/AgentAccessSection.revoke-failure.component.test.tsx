import type { ListedAuthorizationGrant } from '@shared/types/agent-authorization-grants'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

/*
 * A revoke the Session Host refuses, such as one that could not change this machine's approvals
 * file, leaves the approval in effect, and Settings says so in its own words.
 */

const api = vi.hoisted(() => ({
  getProjectPreferences: vi.fn(),
  listAuthorizationGrants: vi.fn(),
  revokeAuthorization: vi.fn(),
  getCliShimStatus: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api }))

import { usePreferencesStore } from '@/features/settings/state'
import { AgentAccessSection } from '../sections/AgentAccessSection'

const PROJECT = '/tmp/project'

const commentsGrant: ListedAuthorizationGrant = {
  requester: 'Pull requests',
  requesterId: 'openwaggle:pull-requests',
  capability: 'actions.execute',
  resource: 'comment:github.com/OpenWaggle/OpenWaggle',
  grantedAt: 3,
  place: 'machine',
}

beforeEach(() => {
  vi.resetAllMocks()
  api.getProjectPreferences.mockResolvedValue(null)
  api.listAuthorizationGrants.mockResolvedValue({ grants: [commentsGrant] })
  api.getCliShimStatus.mockResolvedValue({
    management: 'user-shim',
    state: 'not-installed',
    commandPath: '/tmp/openwaggle',
    onPath: true,
  })
  const initial = usePreferencesStore.getInitialState()
  usePreferencesStore.setState({
    ...initial,
    settings: { ...initial.settings, projectPath: PROJECT },
  })
})

it('says a revoke the Host refused left the approval in effect, with no raw error', async () => {
  api.revokeAuthorization.mockRejectedValue(new Error('JSON Parse error: Unexpected identifier'))
  render(<AgentAccessSection />)

  fireEvent.click(await screen.findByRole('button', { name: /^Revoke Comments on pull requests/u }))

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not revoke this approval. It is still in effect.',
  )
  expect(screen.queryByText(/JSON Parse error/u)).toBeNull()
  expect(screen.getByText('Comments on pull requests in OpenWaggle/OpenWaggle')).toBeInTheDocument()
})
