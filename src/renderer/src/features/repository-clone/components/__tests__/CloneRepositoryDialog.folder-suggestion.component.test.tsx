import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useProjectCloneStore } from '../../state/project-clone-store'
import { CloneRepositoryDialog } from '../CloneRepositoryDialog'

/*
 * The folder name a source suggests belongs to the source: picking a repository from a host must
 * not leave its name in the field when the person switches to From URL.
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
  readonly parentDirectory?: string
  readonly folderName?: string
}

function answer(operation: Operation) {
  if (operation.action === 'list-hosts') {
    return { hosts: [{ provider: 'github', host: 'github.com' }] }
  }
  if (operation.action === 'list-repositories') {
    return {
      ok: true,
      repositories: [
        {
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
          existingProjectPath: null,
        },
      ],
    }
  }
  if (operation.action === 'inspect') {
    return { status: 'ready', fullPath: `${operation.parentDirectory}/${operation.folderName}` }
  }
  if (operation.action !== 'inspect-url') return {}
  return {
    ok: true,
    normalizedUrl: 'https://git.example.test/acme/other.git',
    transport: 'https',
    host: 'git.example.test',
    owner: 'acme',
    repositoryName: 'other',
    displayName: 'acme/other',
    repository: null,
    existingProjectPath: null,
  }
}

describe('CloneRepositoryDialog folder name suggestion', () => {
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

  it("names the folder after the URL's repository once the tab changes from a host pick", async () => {
    const user = userEvent.setup()
    render(<CloneRepositoryDialog onClose={vi.fn()} />)

    await user.click(await screen.findByText('acme/widgets'))
    expect(await screen.findByLabelText('Folder name')).toHaveProperty('value', 'widgets')

    await user.click(screen.getByRole('tab', { name: 'From URL' }))
    await user.click(await screen.findByLabelText('Repository URL (HTTPS or SSH)'))
    await user.paste('https://git.example.test/acme/other.git')

    await waitFor(() => {
      expect(screen.getByLabelText('Folder name')).toHaveProperty('value', 'other')
    })
  })

  it('keeps a name the person typed across the tabs', async () => {
    const user = userEvent.setup()
    render(<CloneRepositoryDialog onClose={vi.fn()} />)

    await user.click(await screen.findByText('acme/widgets'))
    const folder = await screen.findByLabelText('Folder name')
    fireEvent.change(folder, { target: { value: 'mine' } })

    await user.click(screen.getByRole('tab', { name: 'From URL' }))
    await user.click(await screen.findByLabelText('Repository URL (HTTPS or SSH)'))
    await user.paste('https://git.example.test/acme/other.git')

    await waitFor(() => {
      expect(screen.getByLabelText('Folder name')).toHaveProperty('value', 'mine')
    })
  })
})
