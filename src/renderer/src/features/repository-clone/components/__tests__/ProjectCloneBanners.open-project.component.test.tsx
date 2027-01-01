import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { useProjectCloneStore } from '../../state/project-clone-store'
import { SidebarCloneBanner } from '../ProjectCloneBanners'

/*
 * QA of #827: "Open project" on a finished clone did nothing visible when that project was
 * already the selected one, and the banner stayed until dismissed.
 */

const mocks = vi.hoisted(() => ({
  repositoryClone: vi.fn(async () => ({ dismissed: true })),
  setProjectPath: vi.fn(async () => undefined),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({ api: { repositoryClone: mocks.repositoryClone } }))

const DESTINATION = '/work/projects/widgets'

function done(overrides: Partial<BackgroundRepositoryCloneSnapshot> = {}) {
  const value: BackgroundRepositoryCloneSnapshot = {
    cloneId: 'clone-1',
    displayName: 'acme/widgets',
    remoteUrl: 'https://git.example.test/acme/widgets.git',
    destinationPath: DESTINATION,
    parentDirectory: '/work/projects',
    folderName: 'widgets',
    repository: null,
    phase: 'done',
    percent: null,
    message: '',
    stalled: false,
    error: null,
    errorCode: null,
    projectPath: DESTINATION,
    startedAt: 1,
    endedAt: 2,
    sequence: 2,
    ...overrides,
  }
  return value
}

describe('Open project on a finished clone', () => {
  beforeEach(() => {
    mocks.repositoryClone.mockClear()
    mocks.setProjectPath.mockReset().mockResolvedValue(undefined)
    useProjectCloneStore.getState().resetForTests()
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, projectPath: DESTINATION },
      isLoaded: true,
      setProjectPath: mocks.setProjectPath,
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('dismisses the banner, also when the project is already the selected one', async () => {
    useProjectCloneStore.getState().upsertSnapshot(done())
    render(<SidebarCloneBanner />)

    fireEvent.click(screen.getByRole('button', { name: 'Open project' }))

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Open project' })).toBeNull())
    expect(useProjectCloneStore.getState().clones).toEqual([])
    expect(mocks.repositoryClone).toHaveBeenCalledWith({ action: 'dismiss', cloneId: 'clone-1' })
  })

  it('keeps the banner when the project could not be opened', async () => {
    mocks.setProjectPath.mockRejectedValue(new Error('gone'))
    useProjectCloneStore.getState().upsertSnapshot(done())
    render(<SidebarCloneBanner />)

    fireEvent.click(screen.getByRole('button', { name: 'Open project' }))

    await waitFor(() => expect(mocks.setProjectPath).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Open project' })).toBeTruthy()
    expect(mocks.repositoryClone).not.toHaveBeenCalled()
  })
})
