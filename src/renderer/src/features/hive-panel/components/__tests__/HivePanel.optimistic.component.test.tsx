import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginSessionRemoval, useSessionRemovalStore } from '@/features/sessions/state'
import { registerSidebarSessionActions } from '@/features/sidebar/lib'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useHivePanelViewStore } from '../../state/hive-panel-view-store'
import { useHivePendingTitlesStore } from '../../state/hive-pending-titles-store'

const api = vi.hoisted(() => ({
  listHiveTreeSessionCatalogPage: vi.fn(),
  unarchiveSession: vi.fn(),
  updateSessionTitle: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => vi.fn(async () => undefined),
}))

import { HivePanel } from '../HivePanel'

import { hivePage, sessionActionsStub, summary, workerLineage } from './hive-panel.test-utils'

/** What the Host holds: its Hive reads list it, and its answers change it. */
let hive: SessionSummary[] = []

function worker(id: string, overrides: Partial<SessionSummary> = {}) {
  return summary(id, { lineage: { ...workerLineage, delegationState: 'accepted' }, ...overrides })
}

function setOnHost(id: string, change: Partial<SessionSummary>) {
  hive = hive.map((session) => (String(session.id) === id ? { ...session, ...change } : session))
}

async function renderHive() {
  const rendered = renderWithQueryClient(
    <HivePanel sessionId="queen" sessionInHive onClose={vi.fn()} />,
  )
  await screen.findByRole('button', { name: /Open Queen Session: queen/ })
  return rendered.client
}

const archivedGroup = () => screen.queryByRole('button', { name: /^Archived · / })
const workerRow = (title: string) =>
  screen.queryByRole('button', { name: new RegExp(`Open Worker Session: ${title},`) })

beforeEach(() => {
  useHivePanelViewStore.setState({ view: 'by-next-actor', showArchived: false, collapsed: {} })
  useSessionRemovalStore.setState({ removals: new Map(), archives: new Map(), restores: new Map() })
  useHivePendingTitlesStore.setState({ titles: new Map() })
  useUIStore.getState().clearToast()
  for (const mock of Object.values(api)) mock.mockReset()
  hive = [worker('live'), worker('old', { archived: true })]
  api.listHiveTreeSessionCatalogPage.mockImplementation(async () => hivePage(hive))
  registerSidebarSessionActions(sessionActionsStub())
})

afterEach(() => {
  registerSidebarSessionActions(null)
})

describe('Hive rows before the Host answers', () => {
  it.each([
    ['restored', null, undefined],
    ['archived again, with the reason', 'Host unavailable', 'Archived · 1'],
  ])('shows Unarchive at the click, and the row ends %s', async (_case, refusal, group) => {
    const answer = Promise.withResolvers<void>()
    api.unarchiveSession.mockReturnValue(answer.promise)
    const client = await renderHive()
    fireEvent.click(screen.getByRole('button', { name: 'Archived · 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open session actions for old' }))

    fireEvent.click(await screen.findByRole('button', { name: 'Unarchive session' }))
    // A read before the Host answers still lists it archived.
    await client.refetchQueries()

    expect(archivedGroup()).toBeNull()
    expect(workerRow('old')).toBeInTheDocument()
    if (refusal === null) {
      setOnHost('old', { archived: false })
      answer.resolve()
    } else {
      answer.reject(new Error(refusal))
    }
    await waitFor(() => expect(useSessionRemovalStore.getState().restores.size).toBe(0))
    expect(archivedGroup()?.textContent ?? undefined).toBe(group)
    expect(useUIStore.getState().toastData?.message).toBe(
      refusal === null ? undefined : `Unable to unarchive old: ${refusal}`,
    )
  })

  it('shows a member archived elsewhere as archived, and one deleted elsewhere gone with its Workers', async () => {
    hive = [
      worker('live'),
      worker('doomed'),
      worker('under-doomed', {
        lineage: { ...workerLineage, parentSessionId: SessionId('doomed') },
      }),
    ]
    await renderHive()

    const endArchive = beginSessionRemoval([SessionId('live')], 'archive')
    const endDelete = beginSessionRemoval([SessionId('doomed')], 'delete')

    expect(await screen.findByRole('button', { name: 'Archived · 1' })).toBeInTheDocument()
    expect(workerRow('doomed')).toBeNull()
    expect(workerRow('under-doomed')).toBeNull()
    endArchive()
    endDelete()
    expect(
      await screen.findByRole('button', { name: /Open Worker Session: doomed,/ }),
    ).toBeVisible()
  })

  it.each([
    ['keeps the new title once the Host renamed it', null, 'Renamed'],
    [
      'ends on the title the Host has when it refuses, and says why',
      'Title is locked',
      'Named elsewhere',
    ],
  ])('%s', async (_case, refusal, ending) => {
    const answer = Promise.withResolvers<void>()
    api.updateSessionTitle.mockReturnValue(answer.promise)
    await renderHive()
    fireEvent.click(screen.getByRole('button', { name: 'Open session actions for live' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rename session' }))
    const input = await screen.findByRole('textbox', { name: 'Session title' })

    fireEvent.change(input, { target: { value: 'Renamed' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(
      await screen.findByRole('button', { name: /Open Worker Session: Renamed,/ }),
    ).toBeVisible()
    if (refusal === null) {
      setOnHost('live', { title: 'Renamed' })
      answer.resolve()
    } else {
      // Renamed elsewhere meanwhile: the row ends on what the Host has, not on what it showed.
      setOnHost('live', { title: 'Named elsewhere' })
      answer.reject(new Error(refusal))
    }
    await waitFor(() => expect(useHivePendingTitlesStore.getState().titles.size).toBe(0))
    expect(workerRow(ending)).toBeInTheDocument()
    if (refusal !== null) {
      expect(useUIStore.getState().toastData?.message).toBe(`Failed to rename session: ${refusal}`)
    }
  })
})
