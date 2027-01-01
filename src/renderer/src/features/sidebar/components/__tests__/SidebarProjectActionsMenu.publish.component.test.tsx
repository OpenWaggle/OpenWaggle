import type { RepositoryPublishInspectResult } from '@shared/types/repository-publish'
import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SidebarProjectGroup } from '../../lib/sidebar-project-groups'
import type { SidebarProjectActions } from '../../model'

const apiMocks = vi.hoisted(() => ({ publishRepository: vi.fn() }))

vi.mock('@/shared/lib/ipc', () => ({ api: { publishRepository: apiMocks.publishRepository } }))
vi.mock('@/features/desktop-notifications', () => ({
  useProjectNotificationMute: () => ({ muted: false, toggle: vi.fn() }),
}))

import { ProjectActionsMenu } from '../SidebarProjectActionsMenu'

const PROJECT_PATH = '/work/widgets'

const GROUP: SidebarProjectGroup = {
  projectPath: PROJECT_PATH,
  sessions: [],
  firstSessionCreatedAt: 0,
  latestUpdatedAt: 0,
  allSessions: [],
  parallelWaggleGroups: [],
  parallelWaggleMemberSessions: [],
}

const ACTIONS: SidebarProjectActions = {
  newSession: vi.fn(),
  openInFinder: vi.fn(),
  rename: vi.fn(),
  archiveSessions: vi.fn(),
  remove: vi.fn(),
  toggleCollapsed: vi.fn(),
}

const GITHUB = { provider: 'github', providerLabel: 'GitHub', host: 'github.com' } as const
const GITLAB = {
  provider: 'gitlab',
  providerLabel: 'GitLab',
  host: 'gitlab.example.test',
} as const

function readyFor(hosts: readonly (typeof GITHUB | typeof GITLAB)[]) {
  const ready: RepositoryPublishInspectResult = {
    status: 'ready',
    projectPath: PROJECT_PATH,
    branch: 'main',
    suggestedName: 'widgets',
    hosts: hosts.map((host) => ({ ...host, remoteName: 'origin', owners: [] })),
  }
  return ready
}

function renderOpenMenu() {
  return render(
    <ProjectActionsMenu
      group={GROUP}
      projectLabel="widgets"
      menuOpen
      setMenuOpen={vi.fn()}
      actions={ACTIONS}
    />,
  )
}

describe('ProjectActionsMenu publish entry', () => {
  beforeEach(() => {
    apiMocks.publishRepository.mockReset()
  })

  it.each([
    ['one host', [GITHUB], 'Publish to GitHub…'],
    ['several hosts', [GITHUB, GITLAB], 'Publish repository…'],
  ] as const)('names the action for %s', async (_label, hosts, expected) => {
    apiMocks.publishRepository.mockResolvedValue(readyFor(hosts))
    renderOpenMenu()

    expect(await screen.findByRole('button', { name: expected })).toBeInTheDocument()
    expect(apiMocks.publishRepository).toHaveBeenCalledWith({
      action: 'inspect',
      projectPath: PROJECT_PATH,
      includeOwners: false,
    })
  })

  it('hides the action when no connected host can create a repository for the project', async () => {
    const unavailable: RepositoryPublishInspectResult = {
      status: 'unavailable',
      reason: 'no-connected-hosts',
      message: 'Connect an account first.',
      projectPath: PROJECT_PATH,
    }
    apiMocks.publishRepository.mockResolvedValue(unavailable)
    renderOpenMenu()

    await waitFor(() => {
      expect(apiMocks.publishRepository).toHaveBeenCalledOnce()
    })
    expect(screen.getByRole('button', { name: /open in finder/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /publish/i })).toBeNull()
  })
})
