import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useProjectCloneStore } from '../../state/project-clone-store'
import { ComposerCloneBanner, SidebarCloneBanner } from '../ProjectCloneBanners'

/*
 * A clone the person cancelled is not an error: its banners are neutral, where a failure keeps the
 * error border and the alert role.
 */

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({ api: { repositoryClone: vi.fn() } }))

function snapshot(phase: BackgroundRepositoryCloneSnapshot['phase']) {
  const value: BackgroundRepositoryCloneSnapshot = {
    cloneId: 'clone-1',
    displayName: 'acme/widgets',
    remoteUrl: 'https://github.com/acme/widgets.git',
    destinationPath: '/work/projects/widgets',
    parentDirectory: '/work/projects',
    folderName: 'widgets',
    repository: null,
    phase,
    percent: null,
    message: '',
    stalled: false,
    error: phase === 'failed' ? 'Could not reach git.example.test.' : null,
    errorCode: phase === 'failed' ? 'network' : null,
    projectPath: null,
    startedAt: 1,
    endedAt: 2,
    sequence: 2,
  }
  return value
}

function banner(testId: string) {
  return document.querySelector(`[data-qa="${testId}"]`)
}

describe('clone banners of an ended clone', () => {
  beforeEach(() => {
    useProjectCloneStore.getState().resetForTests()
  })

  afterEach(() => {
    cleanup()
  })

  it.each([
    ['sidebar-clone-banner', () => <SidebarCloneBanner />],
    ['composer-clone-banner', () => <ComposerCloneBanner projectPath="/work/projects/widgets" />],
  ])('keeps the %s of a cancelled clone neutral', (testId, view) => {
    useProjectCloneStore.getState().upsertSnapshot(snapshot('cancelled'))
    render(view())

    const element = banner(testId)
    expect(element?.className).toContain('border-border')
    expect(element?.className).not.toContain('border-warning')
    expect(element?.className).not.toContain('border-error')
    expect(element?.querySelector('.text-warning, .text-error-text')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['sidebar-clone-banner', () => <SidebarCloneBanner />],
    ['composer-clone-banner', () => <ComposerCloneBanner projectPath="/work/projects/widgets" />],
  ])('keeps the error look of a failed clone in the %s', (testId, view) => {
    useProjectCloneStore.getState().upsertSnapshot(snapshot('failed'))
    render(view())

    const element = banner(testId)
    expect(element?.className).toContain('border-error/40')
    expect(element?.querySelector('.text-error-text')).not.toBeNull()
  })

  it('announces a failed composer banner as an alert and a cancelled one as a status', () => {
    useProjectCloneStore.getState().upsertSnapshot(snapshot('failed'))
    const failed = render(<ComposerCloneBanner projectPath="/work/projects/widgets" />)
    expect(screen.getByRole('alert')).toBeTruthy()
    failed.unmount()

    useProjectCloneStore.getState().upsertSnapshot({ ...snapshot('cancelled'), sequence: 3 })
    render(<ComposerCloneBanner projectPath="/work/projects/widgets" />)
    expect(screen.getByRole('status')).toBeTruthy()
  })
})
