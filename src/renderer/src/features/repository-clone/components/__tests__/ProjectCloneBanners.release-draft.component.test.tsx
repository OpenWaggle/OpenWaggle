import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useProjectCloneStore } from '../../state/project-clone-store'
import { ComposerCloneBanner, SidebarCloneBanner } from '../ProjectCloneBanners'

/*
 * QA of #827: a clone that failed or was cancelled registers no project, so the draft that moved
 * onto its destination must move back, or the sidebar shows a phantom project row for it.
 */

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({
  api: { repositoryClone: vi.fn(async () => ({ dismissed: true })) },
}))

const DESTINATION = '/work/projects/broken-repo'
const PREVIOUS_PROJECT = '/work/projects/hello-world'

function snapshot(
  phase: BackgroundRepositoryCloneSnapshot['phase'],
  overrides: Partial<BackgroundRepositoryCloneSnapshot> = {},
) {
  const value: BackgroundRepositoryCloneSnapshot = {
    cloneId: 'clone-1',
    displayName: 'acme/broken-repo',
    remoteUrl: 'https://git.example.test/acme/broken-repo.git',
    destinationPath: DESTINATION,
    parentDirectory: '/work/projects',
    folderName: 'broken-repo',
    repository: null,
    phase,
    percent: null,
    message: '',
    stalled: false,
    error: phase === 'failed' ? 'Repository not found.' : null,
    errorCode: phase === 'failed' ? 'no-access' : null,
    projectPath: null,
    startedAt: 1,
    endedAt: null,
    sequence: 1,
    ...overrides,
  }
  return value
}

function draftProject() {
  return useChatStore.getState().draftSession?.projectPath
}

describe('a clone that did not finish releases its draft', () => {
  beforeEach(() => {
    useProjectCloneStore.getState().resetForTests()
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, projectPath: PREVIOUS_PROJECT },
      isLoaded: true,
    })
    useChatStore.setState({ activeSessionId: null, activeSession: null, draftSession: null })
  })

  afterEach(() => {
    cleanup()
  })

  it.each(['failed', 'cancelled'] as const)(
    'points the draft back at the open project as soon as the clone is %s',
    (phase) => {
      useChatStore.getState().startDraftSession(DESTINATION)
      useProjectCloneStore.getState().upsertSnapshot(snapshot('receiving'))
      render(<SidebarCloneBanner />)
      expect(draftProject()).toBe(DESTINATION)

      act(() => {
        useProjectCloneStore.getState().upsertSnapshot(snapshot(phase, { sequence: 2 }))
      })

      expect(draftProject()).toBe(PREVIOUS_PROJECT)
    },
  )

  it('does the same from the composer banner of the cloning draft', () => {
    useChatStore.getState().startDraftSession(DESTINATION)
    useProjectCloneStore.getState().upsertSnapshot(snapshot('failed'))

    render(<ComposerCloneBanner projectPath={DESTINATION} />)

    expect(draftProject()).toBe(PREVIOUS_PROJECT)
  })

  it('releases a draft that moved back onto the destination when the clone is dismissed', () => {
    useProjectCloneStore.getState().upsertSnapshot(snapshot('cancelled'))
    render(<SidebarCloneBanner />)
    // "Open" on the banner, or the person, put a draft on the destination again.
    act(() => {
      useChatStore.getState().startDraftSession(DESTINATION)
    })
    expect(draftProject()).toBe(DESTINATION)

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss acme/broken-repo clone status' }))

    expect(draftProject()).toBe(PREVIOUS_PROJECT)
    expect(useProjectCloneStore.getState().clones).toEqual([])
  })

  it('leaves a draft on another project alone', () => {
    useChatStore.getState().startDraftSession('/work/projects/other')
    useProjectCloneStore.getState().upsertSnapshot(snapshot('failed'))

    render(<SidebarCloneBanner />)

    expect(draftProject()).toBe('/work/projects/other')
  })

  it('leaves an open Session alone', () => {
    useChatStore.setState({
      activeSessionId: SessionId('session-1'),
      draftSession: { projectPath: DESTINATION },
    })
    useProjectCloneStore.getState().upsertSnapshot(snapshot('failed'))

    render(<SidebarCloneBanner />)

    expect(draftProject()).toBe(DESTINATION)
  })

  it('keeps the draft on the destination while the clone runs and once it is done', () => {
    useChatStore.getState().startDraftSession(DESTINATION)
    useProjectCloneStore.getState().upsertSnapshot(snapshot('receiving'))
    render(<SidebarCloneBanner />)
    expect(draftProject()).toBe(DESTINATION)

    act(() => {
      useProjectCloneStore
        .getState()
        .upsertSnapshot(snapshot('done', { sequence: 4, projectPath: DESTINATION }))
    })

    expect(draftProject()).toBe(DESTINATION)
  })
})
