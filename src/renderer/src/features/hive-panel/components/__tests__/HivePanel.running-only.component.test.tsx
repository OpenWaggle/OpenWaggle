import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import type { SessionStatus } from '@shared/types/session-status'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStatusStore } from '@/features/sessions/state'
import { registerSidebarSessionActions } from '@/features/sidebar/lib'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { showHiveRunningOnly, useHivePanelViewStore } from '../../state/hive-panel-view-store'

const listHiveTreeSessionCatalogPage = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', () => ({ api: { listHiveTreeSessionCatalogPage } }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => vi.fn(),
}))

import { HivePanel } from '../HivePanel'

import { hivePage, summary, workerLineage } from './hive-panel.test-utils'

/*
 * #639: the header's `n Workers running` opens the Hive panel on the Queen and the Workers running
 * at that moment, and the list follows each Run as it starts and ends.
 */

function child(id: string, parent: string, createdAt: number, run?: 'active' | 'completed') {
  const session: SessionSummary = summary(id, {
    createdAt,
    lineage: { ...workerLineage, parentSessionId: SessionId(parent), parentTitle: parent },
    ...(run === undefined ? {} : { latestRun: { status: run, updatedAt: 1 } }),
  })
  return session
}

/** Queen → a (done), b (running); a → a1 (running), a2 (done); b → b1 (idle). */
const hive = [
  child('a', 'queen', 1, 'completed'),
  child('b', 'queen', 2, 'active'),
  child('a1', 'a', 3, 'active'),
  child('a2', 'a', 4, 'completed'),
  child('b1', 'b', 5),
]

let statusClock = 100

function setStatus(id: string, status: SessionStatus) {
  statusClock += 1
  act(() => useSessionStatusStore.getState().setStatus(SessionId(id), status, statusClock))
}

function rowNames() {
  return within(screen.getByRole('tree', { name: 'Hive' }))
    .getAllByRole('treeitem')
    .map((row) =>
      row
        .getAttribute('aria-label')
        ?.split(',')[0]
        ?.replace(/^Open \w+ Session: /u, ''),
    )
}

function item(name: string) {
  return screen.getByRole('treeitem', { name: new RegExp(`Session: ${name}\\b`, 'u') })
}

function chip() {
  return screen.getByText(/^Running only · /u)
}

async function renderHive(members: readonly SessionSummary[] = hive, sessionId = 'queen') {
  listHiveTreeSessionCatalogPage.mockResolvedValue(hivePage(members))
  renderWithQueryClient(<HivePanel sessionId={sessionId} sessionInHive onClose={vi.fn()} />)
  await screen.findByRole('treeitem', { name: /Session: queen\b/u })
}

describe('HivePanel Running only filter', () => {
  beforeEach(() => {
    listHiveTreeSessionCatalogPage.mockReset()
    registerSidebarSessionActions(null)
    useSessionStatusStore.setState({ statuses: new Map(), statusUpdatedAt: new Map() })
    // A collapsed parent and the grouped view, remembered from the full Hive, must not hide them.
    useHivePanelViewStore.setState({
      view: 'by-next-actor',
      showArchived: false,
      collapsed: { a: true },
      runningOnlyFor: null,
    })
    showHiveRunningOnly('queen')
  })

  it('lists the Queen and the running Workers, each under a greyed parent when it is idle', async () => {
    await renderHive()

    expect(rowNames()).toEqual(['queen', 'a', 'a1', 'b'])
    expect(chip()).toHaveTextContent('Running only · 2')
    // The Queen is the anchor and a running parent is a Running Worker: neither is greyed.
    expect(item('queen')).not.toHaveAttribute('data-dimmed')
    expect(item('b')).not.toHaveAttribute('data-dimmed')
    expect(item('a')).toHaveAttribute('data-path-context', 'true')
    expect(item('a')).toHaveAttribute('data-dimmed', 'true')
    expect(item('a')).toHaveAccessibleName(
      expect.stringContaining('shown as the path to running Workers'),
    )
    expect(item('a')).toHaveAttribute('aria-expanded', 'true')
    // The view toggles apply to the whole Hive; the chip and Show all take their place.
    expect(screen.queryByRole('button', { name: 'By next actor' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show archived' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Show all' })).toBeVisible()
  })

  it('drops a Worker that finishes at once and adds one that starts', async () => {
    await renderHive()

    setStatus('a1', 'completed')
    expect(rowNames()).toEqual(['queen', 'b'])
    expect(chip()).toHaveTextContent('Running only · 1')

    setStatus('b1', 'connecting')
    expect(rowNames()).toEqual(['queen', 'b', 'b1'])
    expect(chip()).toHaveTextContent('Running only · 2')
  })

  it('says when nothing runs and offers Show all instead of an empty table', async () => {
    await renderHive()

    setStatus('a1', 'completed')
    setStatus('b', 'error')
    expect(screen.queryByRole('tree')).toBeNull()
    expect(screen.getByText('No Workers are running right now.')).toBeVisible()
    expect(chip()).toHaveTextContent('Running only · 0')

    fireEvent.click(screen.getByRole('button', { name: 'Show all' }))
    expect(screen.queryByText(/^Running only/u)).toBeNull()
    // Back to the view the person left: By next actor, over the whole Hive.
    expect(screen.getByRole('button', { name: 'By next actor' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(useHivePanelViewStore.getState().runningOnlyFor).toBeNull()
  })

  it('returns to the whole tree when its chip is removed', async () => {
    useHivePanelViewStore.setState({ view: 'tree' })
    await renderHive()

    fireEvent.click(screen.getByRole('button', { name: 'Remove Running only filter' }))
    expect(screen.queryByText(/^Running only/u)).toBeNull()
    // The full tree keeps its remembered collapsed parent.
    expect(rowNames()).toEqual(['queen', 'a', 'b', 'b1'])
    expect(item('a')).not.toHaveAttribute('data-path-context')
  })

  it('keeps listing the clicked Session’s running Workers after a row opens another one', async () => {
    await renderHive(hive, 'a1')

    expect(rowNames()).toEqual(['queen', 'a', 'a1', 'b'])
    expect(chip()).toHaveTextContent('Running only · 2')
  })

  it('shows the whole Hive when the filter was set for a Session outside it', async () => {
    showHiveRunningOnly('another-hive')
    useHivePanelViewStore.setState({ view: 'tree', collapsed: {} })
    await renderHive()

    expect(screen.queryByText(/^Running only/u)).toBeNull()
    expect(rowNames()).toEqual(['queen', 'a', 'a1', 'a2', 'b', 'b1'])
  })
})
