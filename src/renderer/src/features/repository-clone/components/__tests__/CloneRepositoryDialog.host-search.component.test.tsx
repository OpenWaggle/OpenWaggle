import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useProjectCloneStore } from '../../state/project-clone-store'
import { CloneRepositoryDialog } from '../CloneRepositoryDialog'

/*
 * QA of #827: a host-picked repository stayed selected after a search hid its row, leaving "No
 * repositories match your search." beside a stale "Already added as a project" callout.
 */

const repositoryCloneMock = vi.hoisted(() => vi.fn())

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({
  api: {
    repositoryClone: repositoryCloneMock,
    selectProjectFolder: vi.fn(),
    updateSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })),
    getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })),
  },
}))

interface Operation {
  readonly action: string
  readonly query?: string
  readonly parentDirectory?: string
  readonly folderName?: string
}

const WIDGETS = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
  fullName: 'acme/widgets',
  description: null,
  isPrivate: false,
  defaultBranch: 'main',
  updatedAt: null,
  cloneUrl: 'https://github.com/acme/widgets.git',
  existingProjectPath: '/work/projects/widgets',
}

function answer(operation: Operation) {
  if (operation.action === 'list-hosts') {
    return { hosts: [{ provider: 'github', host: 'github.com' }] }
  }
  if (operation.action === 'list-repositories') {
    const repositories = operation.query === undefined ? [WIDGETS] : []
    return { ok: true, repositories }
  }
  if (operation.action === 'inspect') {
    return { status: 'ready', fullPath: `${operation.parentDirectory}/${operation.folderName}` }
  }
  return {}
}

describe('CloneRepositoryDialog host search', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useProjectCloneStore.getState().resetForTests()
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, lastCloneParentDirectory: '/work/projects' },
      isLoaded: true,
    })
    useChatStore.setState({ activeSessionId: null, draftSession: null })
    repositoryCloneMock.mockImplementation(async (operation: Operation) => answer(operation))
  })

  afterEach(() => {
    cleanup()
  })

  it('drops the choice, and its already-a-project callout, once a search hides the row', async () => {
    const user = userEvent.setup()
    render(<CloneRepositoryDialog onClose={vi.fn()} />)

    await user.click(await screen.findByText('acme/widgets'))
    expect(await screen.findByText('Already added as a project')).toBeTruthy()

    await user.type(screen.getByRole('searchbox'), 'zzz')

    expect(await screen.findByText('No repositories match your search.')).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByText('Already added as a project')).toBeNull()
    })
  })
})
