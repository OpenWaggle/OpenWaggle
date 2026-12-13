import { act, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { renderSessionSwitch, routeSurfaceMocks } from './route-surfaces.test-harness'

/** Every value the layout's open state took, in order, while `run` switched Sessions. */
function recordOpenStates(run: () => void) {
  const layout = screen.getByTestId('route-right-sidebar-layout')
  const observer = new MutationObserver(() => undefined)
  observer.observe(layout, {
    attributes: true,
    attributeFilter: ['data-open'],
    attributeOldValue: true,
  })
  run()
  const records = observer.takeRecords()
  observer.disconnect()
  return [...records.map((record) => record.oldValue), layout.getAttribute('data-open')]
}

describe('route panel on a Session switch', () => {
  beforeAll(async () => {
    await import('../-chat-route-sidebar')
  }, COLD_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    routeSurfaceMocks.setWorkingPath('/repo')
    useRightSidebarCoordinator.setState({
      activeClaim: null,
      routeBinding: null,
      workspaceBinding: null,
    })
  })

  // First in the file: the Session Tree chunk has not loaded yet, so the panel suspends once.
  it('names the panel it is loading on a first visit, never another panel', async () => {
    const release = routeSurfaceMocks.holdSessionTreeLoad()
    renderSessionSwitch('session-a', { sessionTreeOpen: true })

    // The sidebar chunk's own "Loading…" comes first; then the Session Tree chunk's.
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Loading' })).toHaveTextContent(
        'Loading Session Tree…',
      ),
    ).finally(release)
    expect(await screen.findByText('Session Tree panel')).toBeInTheDocument()
  })

  it.each([
    { name: 'Hive', panel: { hiveOpen: true }, text: 'Hive panel' },
    { name: 'Changes', panel: { diffOpen: true }, text: 'Diff pane' },
    { name: 'Session Tree', panel: { sessionTreeOpen: true }, text: 'Session Tree panel' },
  ])('keeps the $name panel open and mounted through the switch', async ({ panel, text }) => {
    const { switchTo } = renderSessionSwitch('session-a', panel)
    const shown = await screen.findByText(text)

    const openStates = recordOpenStates(() => act(() => switchTo('session-b', panel)))

    expect(openStates).not.toContain('false')
    expect(screen.getByText(text)).toBe(shown)
    expect(useRightSidebarCoordinator.getState().activeClaim).toMatchObject({
      kind: 'route',
      scopeKey: 'session-b',
    })
  })

  it('shows the next Session panel in the switch commit when the panel kind changes', async () => {
    const { switchTo } = renderSessionSwitch('session-a', { diffOpen: true })
    await screen.findByText('Diff pane')

    const openStates = recordOpenStates(() =>
      act(() => switchTo('session-b', { sessionTreeOpen: true })),
    )

    expect(openStates).not.toContain('false')
    expect(await screen.findByText('Session Tree panel')).toBeInTheDocument()
    expect(screen.queryByText('Diff pane')).not.toBeInTheDocument()
  })

  // #547: the switch opens the panel by its ids; its package path and content hash come later.
  it('keeps a remembered extension panel as it learns its package, with no closed frame or focus move', async () => {
    const ids = { extensionId: 'linear', sidePanelId: 'issues' }
    const { switchTo } = renderSessionSwitch('session-a', { diffOpen: true })
    await screen.findByText('Diff pane')
    const typing = screen.getByRole('button', { name: 'Open tree' })
    typing.focus()

    const switchStates = recordOpenStates(() =>
      act(() => switchTo('session-b', { extensionSidePanel: ids })),
    )
    const panel = await screen.findByText('Extension side panel linear/issues')
    const claim = useRightSidebarCoordinator.getState().activeClaim
    const packageStates = recordOpenStates(() =>
      act(() =>
        switchTo('session-b', {
          extensionSidePanel: { ...ids, packagePath: '/pkg', contentHash: 'hash' },
        }),
      ),
    )

    expect([...switchStates, ...packageStates]).not.toContain('false')
    expect(screen.getByText('Extension side panel linear/issues')).toBe(panel)
    expect(panel).toHaveAttribute('data-auto-focus', 'false')
    expect(useRightSidebarCoordinator.getState().activeClaim).toEqual(claim)
    expect(document.activeElement).toBe(typing)
  })

  it('never commits the next Session with its Summary showing when it opens a panel', async () => {
    const { commits, switchTo } = renderSessionSwitch('session-a', {})

    act(() => switchTo('session-b', { hiveOpen: true }))
    expect(await screen.findByText('Hive panel')).toBeInTheDocument()

    const nextSession = commits.filter((commit) => commit.sessionId === 'session-b')
    expect(nextSession.length).toBeGreaterThan(0)
    expect(nextSession).not.toContainEqual(expect.objectContaining({ summaryShown: true }))
  })
})
