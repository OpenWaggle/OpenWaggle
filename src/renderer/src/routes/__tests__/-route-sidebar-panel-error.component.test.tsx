import { screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { renderSessionSwitch, routeSurfaceMocks } from './route-surfaces.test-harness'

const TREE_ERROR = 'Session Tree render failed'

const renderSessionTree = vi.fn<() => string>()

describe('a right sidebar panel that fails to render', () => {
  // The route sidebar is a lazy chunk; load it once so each open sidebar renders on first await.
  beforeAll(async () => {
    // Replaces the harness's Session Tree stand-in with one whose render can throw.
    vi.doMock('@/features/session-tree/components', () => ({
      loadSessionTreePanel: () => Promise.resolve({ default: () => renderSessionTree() }),
    }))
    await import('../-chat-route-sidebar')
  }, COLD_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    routeSurfaceMocks.setWorkingPath('/repo')
    routeSurfaceMocks.setLastPanel('session-tree')
    useRightSidebarCoordinator.setState({ activeClaim: null })
    renderSessionTree.mockImplementation(() => {
      throw new Error(TREE_ERROR)
    })
    // React and the error boundary both report the render error this test causes.
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('does not keep its error over another panel of the same Session', async () => {
    const { switchTo } = renderSessionSwitch('session-1', { sessionTreeOpen: true })
    expect(await screen.findByText(TREE_ERROR)).toBeInTheDocument()

    switchTo('session-1', { hiveOpen: true })

    expect(await screen.findByText('Hive panel')).toBeInTheDocument()
    expect(screen.queryByText(TREE_ERROR)).not.toBeInTheDocument()
  })

  it('does not keep its error over the same panel of another Session', async () => {
    const { switchTo } = renderSessionSwitch('session-1', { sessionTreeOpen: true })
    expect(await screen.findByText(TREE_ERROR)).toBeInTheDocument()

    renderSessionTree.mockImplementation(() => 'Session Tree panel')
    switchTo('session-2', { sessionTreeOpen: true })

    expect(await screen.findByText('Session Tree panel')).toBeInTheDocument()
    expect(screen.queryByText(TREE_ERROR)).not.toBeInTheDocument()
  })
})
