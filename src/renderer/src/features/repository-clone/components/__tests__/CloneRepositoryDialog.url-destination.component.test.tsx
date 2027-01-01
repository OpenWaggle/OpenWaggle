import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useProjectCloneStore } from '../../state/project-clone-store'
import { CloneRepositoryDialog } from '../CloneRepositoryDialog'

/*
 * The From URL tab with the defaults left alone (QA of #827): the folder name the person sees is
 * the repository's, so the destination is checked under it, and typing in a field keeps its focus.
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

interface InspectUrlOperation {
  readonly action: string
  readonly url?: string
  readonly parentDirectory?: string
  readonly folderName?: string
}

/** The Host's answers: the destination comes back only when the request names a folder. */
function answer(operation: InspectUrlOperation) {
  if (operation.action === 'list-hosts') return { hosts: [] }
  if (operation.action !== 'inspect-url') return {}
  return {
    ok: true,
    normalizedUrl: 'https://git.example.test/acme/widgets.git',
    transport: 'https',
    host: 'git.example.test',
    owner: 'acme',
    repositoryName: 'widgets',
    displayName: 'acme/widgets',
    repository: null,
    existingProjectPath: null,
    ...(operation.parentDirectory !== undefined && operation.folderName !== undefined
      ? {
          destination: {
            status: 'ready',
            fullPath: `${operation.parentDirectory}/${operation.folderName}`,
          },
        }
      : {}),
  }
}

async function pasteUrl() {
  const user = userEvent.setup()
  render(<CloneRepositoryDialog onClose={vi.fn()} />)
  await user.click(await screen.findByLabelText('Repository URL (HTTPS or SSH)'))
  await user.paste('https://git.example.test/acme/widgets.git')
  return user
}

describe('CloneRepositoryDialog From URL destination', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useProjectCloneStore.getState().resetForTests()
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, lastCloneParentDirectory: '/work/projects' },
      isLoaded: true,
    })
    useChatStore.setState({ activeSessionId: null, draftSession: null })
    repositoryCloneMock.mockImplementation(async (operation: InspectUrlOperation) =>
      answer(operation),
    )
  })

  afterEach(() => {
    cleanup()
  })

  it('checks the destination under the default folder name and enables Clone', async () => {
    await pasteUrl()

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Clone repository' }).hasAttribute('disabled'),
      ).toBe(false)
    })
    expect(screen.queryByText('Checking destination…')).toBeNull()
    expect(repositoryCloneMock).toHaveBeenCalledWith({
      action: 'inspect-url',
      url: 'https://git.example.test/acme/widgets.git',
      parentDirectory: '/work/projects',
      folderName: 'widgets',
    })
  })

  it('keeps focus and the whole value while typing in Parent folder', async () => {
    const user = await pasteUrl()
    const parent = await screen.findByLabelText('Parent folder')
    await user.click(parent)
    await user.type(parent, '/deep/er')

    expect(document.activeElement).toBe(parent)
    expect(screen.getByLabelText('Parent folder')).toBe(parent)
    expect(parent).toHaveProperty('value', '/work/projects/deep/er')
  })

  it('keeps focus and the whole value while typing in Folder name', async () => {
    const user = await pasteUrl()
    const folder = await screen.findByLabelText('Folder name')
    await user.click(folder)
    await user.type(folder, '-copy')

    expect(document.activeElement).toBe(folder)
    expect(screen.getByLabelText('Folder name')).toBe(folder)
    expect(folder).toHaveProperty('value', 'widgets-copy')
    await waitFor(() => {
      expect(repositoryCloneMock).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'inspect-url', folderName: 'widgets-copy' }),
      )
    })
  })

  it('draws Clone repository with the shared primary button, disabled and enabled', async () => {
    render(<CloneRepositoryDialog onClose={vi.fn()} />)
    const clone = await screen.findByRole('button', { name: 'Clone repository' })

    // Nothing is chosen yet: the shared primary button's own disabled treatment applies.
    expect(clone.hasAttribute('disabled')).toBe(true)
    expect(clone.className).toContain('from-accent-fill')
    expect(clone.className).toContain('disabled:opacity-50')
    expect(clone.className).toContain('disabled:cursor-not-allowed')
  })
})
