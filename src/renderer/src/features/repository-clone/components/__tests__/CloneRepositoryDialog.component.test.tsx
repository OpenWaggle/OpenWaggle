import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useProjectCloneStore } from '../../state/project-clone-store'
import { CloneRepositoryDialog } from '../CloneRepositoryDialog'
import { ComposerCloneBanner, SidebarCloneBanner } from '../ProjectCloneBanners'

const navigateMock = vi.hoisted(() => vi.fn())
const repositoryCloneMock = vi.hoisted(() => vi.fn())
const selectProjectFolderMock = vi.hoisted(() => vi.fn())

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    repositoryClone: repositoryCloneMock,
    selectProjectFolder: selectProjectFolderMock,
    updateSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })),
    getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })),
  },
}))

function makeSnapshot(overrides: Partial<BackgroundRepositoryCloneSnapshot> = {}) {
  const snapshot: BackgroundRepositoryCloneSnapshot = {
    cloneId: 'clone-1',
    displayName: 'acme/widgets',
    remoteUrl: 'https://github.com/acme/widgets.git',
    destinationPath: '/work/projects/widgets',
    parentDirectory: '/work/projects',
    folderName: 'widgets',
    repository: {
      provider: 'github',
      host: 'github.com',
      owner: 'acme',
      repository: 'widgets',
    },
    phase: 'receiving',
    percent: 42,
    message: 'Receiving objects: 42% (21/50)',
    stalled: false,
    error: null,
    errorCode: null,
    projectPath: null,
    startedAt: 1_700_000_000_000,
    endedAt: null,
    sequence: 2,
    ...overrides,
  }
  return snapshot
}

describe('CloneRepositoryDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useProjectCloneStore.getState().resetForTests()
    usePreferencesStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        lastCloneParentDirectory: '/work/projects',
      },
      isLoaded: true,
    })
    useChatStore.setState({
      activeSessionId: null,
      draftSession: null,
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('lists connected host repositories, detects existing projects, and starts a background clone', async () => {
    const onClose = vi.fn()
    repositoryCloneMock.mockImplementation(async (op: { action: string }) => {
      if (op.action === 'list-hosts') {
        return { hosts: [{ provider: 'github', host: 'github.com' }] }
      }
      if (op.action === 'list-repositories') {
        return {
          ok: true,
          repositories: [
            {
              provider: 'github',
              host: 'github.com',
              owner: 'acme',
              repository: 'already-here',
              fullName: 'acme/already-here',
              description: 'Already cloned',
              isPrivate: false,
              defaultBranch: 'main',
              updatedAt: '2026-12-30T08:00:00Z',
              cloneUrl: 'https://github.com/acme/already-here.git',
              existingProjectPath: '/work/projects/already-here',
            },
            {
              provider: 'github',
              host: 'github.com',
              owner: 'acme',
              repository: 'widgets',
              fullName: 'acme/widgets',
              description: 'Fresh repo',
              isPrivate: true,
              defaultBranch: 'main',
              updatedAt: '2026-12-30T09:00:00Z',
              cloneUrl: 'https://github.com/acme/widgets.git',
              existingProjectPath: null,
            },
          ],
        }
      }
      if (op.action === 'inspect') {
        return { status: 'ready', fullPath: '/work/projects/widgets' }
      }
      if (op.action === 'start-clone') {
        return { ok: true, snapshot: makeSnapshot({ phase: 'starting', percent: null }) }
      }
      return {}
    })

    render(<CloneRepositoryDialog onClose={onClose} />)

    await waitFor(() => {
      expect(screen.getByText('acme/already-here')).toBeTruthy()
      expect(screen.getByText('acme/widgets')).toBeTruthy()
    })

    // The Added badge is passive metadata: neutral, never brand amber (ADR 0105).
    const added = screen.getByText('Added')
    expect(added.className).toContain('text-text-secondary')
    expect(added.className).not.toContain('text-accent')

    // Selecting an already-added repository offers Open existing project instead of cloning.
    fireEvent.click(screen.getByText('acme/already-here'))
    expect(screen.getByText('Already added as a project')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open existing project' })).toBeTruthy()

    // Selecting an uncloned repository shows destination picker and starts background clone.
    fireEvent.click(screen.getByText('acme/widgets'))
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Clone repository' }).hasAttribute('disabled'),
      ).toBe(false)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Clone repository' }))
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce()
    })
    expect(useProjectCloneStore.getState().clones).toHaveLength(1)
    expect(useChatStore.getState().draftSession?.projectPath).toBe('/work/projects/widgets')
  })

  it('parses pasted Git URLs in the From URL tab and shows existing-project callout', async () => {
    repositoryCloneMock.mockImplementation(async (op: { action: string; url?: string }) => {
      if (op.action === 'list-hosts') return { hosts: [] }
      if (op.action === 'inspect-url') {
        if (op.url?.startsWith('file://')) {
          return { ok: false, reason: 'Local file:// URLs are not supported.' }
        }
        return {
          ok: true,
          normalizedUrl: 'git@git.example.test:acme/widgets.git',
          transport: 'ssh',
          host: 'git.example.test',
          owner: 'acme',
          repositoryName: 'widgets',
          displayName: 'acme/widgets',
          repository: null,
          existingProjectPath: '/work/projects/widgets',
        }
      }
      return {}
    })

    render(<CloneRepositoryDialog onClose={vi.fn()} />)

    const input = await screen.findByLabelText('Repository URL (HTTPS or SSH)')
    fireEvent.change(input, { target: { value: 'file:///tmp/local' } })
    await waitFor(() => {
      expect(screen.getByText('Local file:// URLs are not supported.')).toBeTruthy()
    })

    fireEvent.change(input, { target: { value: 'git@git.example.test:acme/widgets.git' } })
    await waitFor(() => {
      expect(screen.getByText('Plain Git (SSH)')).toBeTruthy()
      expect(screen.getByText('Already added as a project')).toBeTruthy()
    })
  })
})

describe('ProjectCloneBanners', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useProjectCloneStore.getState().resetForTests()
    repositoryCloneMock.mockResolvedValue({ cancelled: true, dismissed: true })
  })

  afterEach(() => {
    cleanup()
  })

  it('renders sidebar progress, cancel, retry, and dismiss controls', async () => {
    useProjectCloneStore.getState().upsertSnapshot(makeSnapshot())
    render(<SidebarCloneBanner />)

    expect(screen.getByText('acme/widgets')).toBeTruthy()
    expect(screen.getByRole('progressbar')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(repositoryCloneMock).toHaveBeenCalledWith({ action: 'cancel', operationId: 'clone-1' })

    useProjectCloneStore.getState().upsertSnapshot(
      makeSnapshot({
        phase: 'failed',
        error: 'Could not reach github.com.',
        errorCode: 'network',
        sequence: 3,
      }),
    )
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss acme/widgets clone status' }))
    expect(useProjectCloneStore.getState().clones).toEqual([])
  })

  it('renders composer wait banner while the draft project is cloning', () => {
    useProjectCloneStore.getState().upsertSnapshot(makeSnapshot())
    render(<ComposerCloneBanner projectPath="/work/projects/widgets" />)

    expect(screen.getByText('Cloning acme/widgets')).toBeTruthy()
    expect(screen.getByText(/Sending unlocks automatically once the clone finishes/)).toBeTruthy()
  })
})
