import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { CLONE_OPENING_SESSION_MESSAGE } from '@shared/types/repository-clone'
import type { SessionHostEventEnvelope } from '@shared/types/session-host-event'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { parentDirectoryOf } from '@/features/repository-clone/model'
import { CloneAndWorkOnDialog } from '../CloneAndWorkOnDialog'
import { PAGE_DETAIL } from './detail-fixtures'

type HostEventListener = (event: SessionHostEventEnvelope) => void

const mocks = vi.hoisted(() => ({
  repositoryClone: vi.fn(),
  selectProjectFolder: vi.fn(),
  getSettings: vi.fn(),
  listeners: new Set<HostEventListener>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    repositoryClone: mocks.repositoryClone,
    selectProjectFolder: mocks.selectProjectFolder,
    getSettings: mocks.getSettings,
    onSessionHostEvent: (listener: HostEventListener) => {
      mocks.listeners.add(listener)
      return () => {
        mocks.listeners.delete(listener)
      }
    },
  }),
}))

const NON_PROJECT_PAGE: ChangeRequestPageDetail = {
  ...PAGE_DETAIL,
  projectPath: null,
}

function emitCloneProgress(
  operationId: string,
  phase: 'starting' | 'receiving' | 'checking-out',
  percent: number | null,
  message: string,
) {
  for (const listener of mocks.listeners) {
    listener({
      cursor: { hostInstanceId: 'host-1', sequence: 1 },
      timestamp: Date.now(),
      payload: {
        kind: 'repository-clone-progress',
        progress: { operationId, phase, percent, message },
      },
    })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listeners.clear()
  mocks.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS })
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      lastCloneParentDirectory: null,
      recentProjects: ['/work/repos/existing'],
    },
  })
})

function renderDialog(overrides?: {
  readonly onClose?: () => void
  readonly onStarted?: (result: unknown) => void
  readonly onWorkOnRefused?: (message: string) => void
}) {
  const onClose = overrides?.onClose ?? vi.fn()
  const onStarted = overrides?.onStarted ?? vi.fn()
  const onWorkOnRefused = overrides?.onWorkOnRefused ?? vi.fn()
  const view = render(
    <QueryClientProvider client={createRendererQueryClient()}>
      <CloneAndWorkOnDialog
        page={NON_PROJECT_PAGE}
        onClose={onClose}
        onStarted={onStarted}
        onWorkOnRefused={onWorkOnRefused}
      />
    </QueryClientProvider>,
  )
  return { onClose, onStarted, onWorkOnRefused, unmount: view.unmount }
}

describe('CloneAndWorkOnDialog', () => {
  it('handles both POSIX and Windows project paths when deriving default parent directory', () => {
    expect(parentDirectoryOf('/Users/mona/repos/widgets')).toBe('/Users/mona/repos')
    expect(parentDirectoryOf('/Users/mona/repos/widgets/')).toBe('/Users/mona/repos')
    expect(parentDirectoryOf('C:\\work\\repos\\widgets')).toBe('C:\\work\\repos')
    expect(parentDirectoryOf('C:\\widgets')).toBe('C:\\')
    expect(parentDirectoryOf('')).toBe('')
  })

  it('defaults parent folder from recentProjects, prefers lastCloneParentDirectory, and shows full path', async () => {
    mocks.repositoryClone.mockResolvedValue({ status: 'ready', fullPath: '/work/repos/tools' })
    const { unmount } = renderDialog()

    expect(screen.getByLabelText('Parent folder')).toHaveValue('/work/repos')
    expect(screen.getByLabelText('Folder name')).toHaveValue('tools')
    expect(screen.getByText('/work/repos/tools')).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Clone and work on this' })).toBeEnabled(),
    )
    unmount()

    usePreferencesStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        lastCloneParentDirectory: '/saved/clones',
        recentProjects: ['/work/repos/existing'],
      },
    })
    mocks.repositoryClone.mockResolvedValue({ status: 'ready', fullPath: '/saved/clones/tools' })
    renderDialog()

    expect(screen.getByLabelText('Parent folder')).toHaveValue('/saved/clones')
    expect(screen.getByText('/saved/clones/tools')).toBeVisible()
  })

  it('offers adding an existing clone without cloning again', async () => {
    mocks.repositoryClone.mockResolvedValue({
      status: 'existing-clone',
      fullPath: '/work/repos/tools',
    })
    renderDialog()

    expect(await screen.findByText(/already holds a clone of/u)).toBeVisible()
    expect(
      await screen.findByRole('button', { name: 'Add project and work on this' }),
    ).toBeEnabled()
  })

  it('warns and disables cloning when the destination is occupied', async () => {
    mocks.repositoryClone.mockResolvedValue({
      status: 'occupied',
      fullPath: '/work/repos/tools',
      reason:
        'This folder already holds a different Git repository. Choose another folder or name.',
    })
    renderDialog()

    expect(await screen.findByRole('alert')).toHaveTextContent('different Git repository')
    expect(screen.getByRole('button', { name: 'Clone and work on this' })).toBeDisabled()
  })

  it('streams clone progress, allows Cancel, and retries with Try again on failure', async () => {
    const user = userEvent.setup()
    let resolveClone: (value: unknown) => void = () => undefined
    let cloneOperationId = ''
    mocks.repositoryClone.mockImplementation(
      (operation: { action: string; operationId?: string }) => {
        if (operation.action === 'inspect') {
          return Promise.resolve({ status: 'ready', fullPath: '/work/repos/tools' })
        }
        if (operation.action === 'clone-and-work-on') {
          cloneOperationId = operation.operationId ?? ''
          return new Promise((resolve) => {
            resolveClone = resolve
          })
        }
        return Promise.resolve({ cancelled: true })
      },
    )

    const { onStarted, onClose } = renderDialog()
    const startButton = await screen.findByRole('button', { name: 'Clone and work on this' })
    await waitFor(() => expect(startButton).toBeEnabled())

    await user.click(startButton)
    expect(screen.getByLabelText('Parent folder')).toBeDisabled()
    expect(screen.getByRole('progressbar')).toBeVisible()

    act(() => {
      emitCloneProgress(cloneOperationId, 'receiving', 64, 'Receiving objects: 64% (32/50)')
    })
    expect(screen.getByText('Receiving objects: 64% (32/50)')).toBeVisible()
    expect(screen.getByText('64%')).toBeVisible()

    // Cancel sends cancel action for the active operation.
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mocks.repositoryClone).toHaveBeenCalledWith({
      action: 'cancel',
      operationId: cloneOperationId,
    })

    // Simulate failure so Try again shows.
    act(() => {
      resolveClone({
        status: 'clone-failed',
        code: 'network',
        message: 'Could not reach github.com. Check your network connection and try again.',
      })
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach github.com')
    const retryButton = await screen.findByRole('button', { name: 'Try again' })
    await waitFor(() => expect(retryButton).toBeEnabled())

    // Retry succeeds and starts the Session.
    const started = {
      status: 'started',
      sessionId: 'session-42',
      projectPath: '/work/repos/tools',
      branch: 'mk/glab-timeout',
      pushesToRequest: true,
    }
    mocks.repositoryClone.mockImplementation((operation: { action: string }) =>
      operation.action === 'inspect'
        ? Promise.resolve({ status: 'ready', fullPath: '/work/repos/tools' })
        : Promise.resolve(started),
    )

    await user.click(retryButton)
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(started))
    expect(onClose).toHaveBeenCalled()
  })

  it('disables Cancel during existing-clone adoption and post-clone session creation', async () => {
    const user = userEvent.setup()
    let resolveAdopt: (value: unknown) => void = () => undefined
    mocks.repositoryClone.mockImplementation((operation: { action: string }) =>
      operation.action === 'inspect'
        ? Promise.resolve({ status: 'existing-clone', fullPath: '/work/repos/tools' })
        : new Promise((resolve) => {
            resolveAdopt = resolve
          }),
    )

    const { unmount } = renderDialog()
    const adoptButton = await screen.findByRole('button', { name: 'Add project and work on this' })
    await waitFor(() => expect(adoptButton).toBeEnabled())
    await user.click(adoptButton)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    act(() => {
      resolveAdopt({ status: 'clone-failed', code: 'unknown', message: 'stop' })
    })
    unmount()

    let cloneOperationId = ''
    mocks.repositoryClone.mockImplementation(
      (operation: { action: string; operationId?: string }) => {
        if (operation.action === 'inspect') {
          return Promise.resolve({ status: 'ready', fullPath: '/work/repos/tools' })
        }
        cloneOperationId = operation.operationId ?? ''
        return new Promise(() => undefined)
      },
    )
    renderDialog()
    const cloneButton = await screen.findByRole('button', { name: 'Clone and work on this' })
    await waitFor(() => expect(cloneButton).toBeEnabled())
    await user.click(cloneButton)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()

    act(() => {
      emitCloneProgress(cloneOperationId, 'checking-out', 100, CLONE_OPENING_SESSION_MESSAGE)
    })
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  })

  it('unsubscribes and skips dialog callbacks if unmounted mid-clone while still refreshing Settings', async () => {
    const user = userEvent.setup()
    let resolveClone: (value: unknown) => void = () => undefined
    mocks.repositoryClone.mockImplementation((operation: { action: string }) =>
      operation.action === 'inspect'
        ? Promise.resolve({ status: 'ready', fullPath: '/work/repos/tools' })
        : new Promise((resolve) => {
            resolveClone = resolve
          }),
    )

    const { unmount, onClose, onStarted, onWorkOnRefused } = renderDialog()
    const startButton = await screen.findByRole('button', { name: 'Clone and work on this' })
    await waitFor(() => expect(startButton).toBeEnabled())
    await user.click(startButton)
    expect(mocks.listeners.size).toBe(1)

    unmount()
    expect(mocks.listeners.size).toBe(0)

    await act(async () => {
      resolveClone({
        status: 'started',
        sessionId: 'session-99',
        projectPath: '/work/repos/tools',
        branch: 'feat',
        pushesToRequest: true,
      })
      await Promise.resolve()
    })

    expect(mocks.getSettings).toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(onStarted).not.toHaveBeenCalled()
    expect(onWorkOnRefused).not.toHaveBeenCalled()
  })

  it('shows an error instead of sticking in checking state on an unexpected inspect answer', async () => {
    mocks.repositoryClone.mockResolvedValue({ status: 'bogus' })
    renderDialog()

    expect(await screen.findByRole('alert')).toHaveTextContent('unexpected answer')
    expect(screen.getByRole('button', { name: 'Clone and work on this' })).toBeDisabled()
  })
})
