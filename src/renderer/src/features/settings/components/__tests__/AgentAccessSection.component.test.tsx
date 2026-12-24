import type { ListedAuthorizationGrant } from '@shared/types/agent-authorization-grants'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  getProjectPreferencesMock,
  setProjectPreferencesMock,
  listAuthorizationGrantsMock,
  revokeAuthorizationMock,
  updateSettingsMock,
  manageAccessProfilesMock,
  getCliShimStatusMock,
} = vi.hoisted(() => ({
  getProjectPreferencesMock: vi.fn(),
  setProjectPreferencesMock: vi.fn(),
  listAuthorizationGrantsMock: vi.fn(),
  revokeAuthorizationMock: vi.fn(),
  updateSettingsMock: vi.fn(),
  manageAccessProfilesMock: vi.fn(),
  getCliShimStatusMock: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getProjectPreferences: getProjectPreferencesMock,
    setProjectPreferences: setProjectPreferencesMock,
    listAuthorizationGrants: listAuthorizationGrantsMock,
    revokeAuthorization: revokeAuthorizationMock,
    updateSettings: updateSettingsMock,
    manageAccessProfiles: manageAccessProfilesMock,
    getCliShimStatus: getCliShimStatusMock,
  },
}))

import { usePreferencesStore } from '@/features/settings/state'
import { AgentAccessSection } from '../sections/AgentAccessSection'
import { PermissionsSection } from '../sections/PermissionsSection'

const PROJECT = '/tmp/project'

const listIssuesGrant: ListedAuthorizationGrant = {
  requester: 'github-issues',
  requesterId: 'github-issues-id',
  capability: 'mcp.tool-call',
  resource: 'list_issues',
  grantedAt: 1,
  place: 'project',
}

const samplingGrant: ListedAuthorizationGrant = {
  requester: 'github-issues',
  requesterId: 'github-issues-id',
  capability: 'mcp.sampling',
  grantedAt: 2,
  place: 'project',
}

/** The pull request tools' "Always allow", kept on this machine only. */
const commentsGrant: ListedAuthorizationGrant = {
  requester: 'Pull requests',
  requesterId: 'openwaggle:pull-requests',
  capability: 'actions.execute',
  resource: 'comment:github.com/OpenWaggle/OpenWaggle',
  grantedAt: 3,
  place: 'machine',
}

function setProjectPath(projectPath: string | null) {
  const initial = usePreferencesStore.getInitialState()
  usePreferencesStore.setState({
    ...initial,
    settings: { ...initial.settings, projectPath },
  })
}

describe('AgentAccessSection', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    getProjectPreferencesMock.mockResolvedValue(null)
    setProjectPreferencesMock.mockResolvedValue(undefined)
    listAuthorizationGrantsMock.mockResolvedValue({ grants: [] })
    revokeAuthorizationMock.mockResolvedValue(undefined)
    updateSettingsMock.mockResolvedValue(undefined)
    getCliShimStatusMock.mockResolvedValue({
      management: 'user-shim',
      state: 'not-installed',
      commandPath: '/tmp/openwaggle',
      onPath: true,
    })
    setProjectPath(PROJECT)
  })

  it('offers an explicit way to stop overriding the default', async () => {
    // Without this option a project override could never be removed, so a later change to the
    // global default would silently have no effect for that project.
    getProjectPreferencesMock.mockResolvedValue({ authorizationMode: 'ask-for-approval' })
    render(<AgentAccessSection />)

    const select = screen.getByRole('combobox', { name: 'Selected project access mode' })
    await waitFor(() => {
      expect(select).toHaveValue('ask-for-approval')
    })

    fireEvent.change(select, { target: { value: 'inherit' } })

    await waitFor(() => {
      expect(setProjectPreferencesMock).toHaveBeenCalledWith(PROJECT, {
        authorizationMode: null,
      })
    })
  })

  it('lets the user inspect permissions for a named project without CLI or Hive controls', async () => {
    const initial = usePreferencesStore.getState().settings
    usePreferencesStore.setState({
      settings: { ...initial, recentProjects: [PROJECT, '/tmp/another-project'] },
    })
    render(<PermissionsSection />)

    expect(screen.getByRole('button', { name: 'Project: project' })).toBeInTheDocument()
    expect(screen.queryByText('OpenWaggle CLI')).not.toBeInTheDocument()
    expect(screen.queryByText('Multi-agent sessions')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Project: project' }))
    fireEvent.click(screen.getByRole('button', { name: 'another-project (/tmp/another-project)' }))

    await waitFor(() => {
      expect(getProjectPreferencesMock).toHaveBeenCalledWith('/tmp/another-project')
      expect(listAuthorizationGrantsMock).toHaveBeenCalledWith('/tmp/another-project')
    })
  })

  it('shows a project with no override as using the default', async () => {
    render(<AgentAccessSection />)

    await waitFor(() => {
      expect(screen.getByText('This project uses the default above.')).toBeInTheDocument()
    })
    expect(screen.getByRole('combobox', { name: 'Selected project access mode' })).toHaveValue(
      'inherit',
    )
  })

  it('does not claim a project inherits the default when its access mode cannot be read', async () => {
    getProjectPreferencesMock.mockRejectedValue(new Error('host unavailable'))
    render(<AgentAccessSection />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load this project’s access mode',
    )
    expect(screen.getByRole('combobox', { name: 'Selected project access mode' })).toBeDisabled()
    expect(screen.queryByText('This project uses the default above.')).not.toBeInTheDocument()
  })

  it('does not claim no saved approvals when their read fails, and can retry', async () => {
    listAuthorizationGrantsMock
      .mockRejectedValueOnce(new Error('host unavailable'))
      .mockResolvedValueOnce({ grants: [listIssuesGrant] })
    render(<AgentAccessSection />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load saved approvals')
    expect(
      screen.queryByText(
        'This project has no saved approvals. Approvals you keep will appear here.',
      ),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading approvals' }))

    expect(await screen.findByText('github-issues')).toBeInTheDocument()
    expect(listAuthorizationGrantsMock).toHaveBeenCalledTimes(2)
  })

  it('lists a saved approval with its requester, capability and resource', async () => {
    listAuthorizationGrantsMock.mockResolvedValue({ grants: [listIssuesGrant] })
    render(<AgentAccessSection />)

    await waitFor(() => {
      expect(screen.getByText('github-issues')).toBeInTheDocument()
    })
    expect(screen.getByText('Run a tool · list_issues')).toBeInTheDocument()
  })

  it('names the capability alone when a grant has no resource', async () => {
    listAuthorizationGrantsMock.mockResolvedValue({ grants: [samplingGrant] })
    render(<AgentAccessSection />)

    await waitFor(() => {
      expect(screen.getByText('Use your model')).toBeInTheDocument()
    })
  })

  it('says that revoking is not retroactive', async () => {
    render(<AgentAccessSection />)

    expect(
      screen.getByText('Revoking stops future use. It does not recall work already done.'),
    ).toBeInTheDocument()
  })

  it('revokes the exact key and reloads the list', async () => {
    listAuthorizationGrantsMock
      .mockResolvedValueOnce({ grants: [listIssuesGrant] })
      .mockResolvedValueOnce({ grants: [] })
    render(<AgentAccessSection />)

    const revoke = await screen.findByRole('button', {
      name: 'Revoke Run a tool · list_issues for github-issues',
    })
    fireEvent.click(revoke)

    await waitFor(() => {
      expect(revokeAuthorizationMock).toHaveBeenCalledWith(PROJECT, {
        requester: 'github-issues',
        requesterId: 'github-issues-id',
        capability: 'mcp.tool-call',
        resource: 'list_issues',
      })
    })
    await waitFor(() => {
      expect(listAuthorizationGrantsMock).toHaveBeenCalledTimes(2)
    })
  })

  it('marks an approval kept on this machine, names a pull request change, and revokes it', async () => {
    listAuthorizationGrantsMock
      .mockResolvedValueOnce({ grants: [listIssuesGrant, commentsGrant] })
      .mockResolvedValueOnce({ grants: [listIssuesGrant] })
    render(<AgentAccessSection />)

    expect(
      await screen.findByText('Comments on pull requests in OpenWaggle/OpenWaggle'),
    ).toBeInTheDocument()
    const revoke = screen.getByRole('button', {
      name: 'Revoke Comments on pull requests in OpenWaggle/OpenWaggle for Pull requests',
    })
    // Only the machine's approval carries the mark.
    expect(screen.getAllByText('This machine')).toHaveLength(1)
    expect(revoke.closest('div')?.parentElement).toHaveTextContent('This machine')
    fireEvent.click(revoke)

    await waitFor(() => {
      expect(revokeAuthorizationMock).toHaveBeenCalledWith(PROJECT, {
        requester: 'Pull requests',
        requesterId: 'openwaggle:pull-requests',
        capability: 'actions.execute',
        resource: 'comment:github.com/OpenWaggle/OpenWaggle',
      })
    })
    await waitFor(() => {
      expect(screen.queryByText('This machine')).not.toBeInTheDocument()
    })
  })

  it("lists this machine's approvals with no project open, and revokes one there", async () => {
    setProjectPath(null)
    listAuthorizationGrantsMock
      .mockResolvedValueOnce({ grants: [commentsGrant] })
      .mockResolvedValueOnce({ grants: [] })
    render(<AgentAccessSection />)

    fireEvent.click(
      await screen.findByRole('button', { name: /^Revoke Comments on pull requests/ }),
    )
    expect(screen.getByText('Open a project to see its own approvals.')).toBeInTheDocument()
    await waitFor(() => {
      expect(revokeAuthorizationMock).toHaveBeenCalledWith(
        '',
        expect.objectContaining({
          resource: 'comment:github.com/OpenWaggle/OpenWaggle',
        }),
      )
    })
    expect(
      await screen.findByText(
        'This machine keeps no approvals. Open a project to see what it has approved.',
      ),
    ).toBeInTheDocument()
    expect(listAuthorizationGrantsMock).toHaveBeenCalledWith('')
  })

  it("lists the project's approvals and says this machine's could not be read", async () => {
    listAuthorizationGrantsMock.mockResolvedValue({
      grants: [listIssuesGrant],
      machineUnreadable: true,
    })
    render(<AgentAccessSection />)

    expect(
      await screen.findByRole('button', {
        name: 'Revoke Run a tool · list_issues for github-issues',
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The approvals kept on this machine could not be read, so they are not listed and none of them applies.',
    )
    expect(screen.queryByText('Could not load saved approvals')).not.toBeInTheDocument()
  })

  it("says only that this machine's approvals could not be read with no project open", async () => {
    setProjectPath(null)
    listAuthorizationGrantsMock.mockResolvedValue({ grants: [], machineUnreadable: true })
    render(<AgentAccessSection />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The approvals kept on this machine could not be read',
    )
    expect(
      screen.queryByText(
        'This machine keeps no approvals. Open a project to see what it has approved.',
      ),
    ).not.toBeInTheDocument()
  })

  it('reports an empty project rather than an empty card', async () => {
    render(<AgentAccessSection />)

    await waitFor(() => {
      expect(
        screen.getByText(
          'This project has no saved approvals. Approvals you keep will appear here.',
        ),
      ).toBeInTheDocument()
    })
  })
})
