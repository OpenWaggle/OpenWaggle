import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import {
  createPreferencesMock,
  createWorktreeApiMocks,
  entry,
  inventory,
  OTHER_PROJECT,
  PROJECT,
  preview,
  rowTitled,
} from './worktree-inventory-fixtures'

const mocks = vi.hoisted(() => {
  const api: Record<string, unknown> = {}
  const preferences: Record<string, unknown> = {}
  return { api, preferences }
})
vi.mock('@/features/settings/state/preferences-store', () => ({
  usePreferencesStore: (select: (value: unknown) => unknown) => select(mocks.preferences),
}))
vi.mock('@/shared/lib/ipc', () => ({ api: mocks.api }))

import { WorktreesSection } from '../WorktreesSection'

let api = createWorktreeApiMocks()

beforeEach(() => {
  api = createWorktreeApiMocks()
  Object.assign(mocks.api, api)
  Object.assign(mocks.preferences, createPreferencesMock())
})

it('drops the project filter when that project leaves the list', async () => {
  const mine = entry({ path: '/wt/mine' })
  api.getWorktreeInventory.mockResolvedValue(
    inventory([mine, entry({ path: '/wt/theirs', projectPath: OTHER_PROJECT })]),
  )
  renderWithQueryClient(<WorktreesSection />)
  await rowTitled('mine')
  fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), {
    target: { value: OTHER_PROJECT },
  })
  await waitFor(() => expect(screen.queryByText('mine')).not.toBeInTheDocument())

  // Its last worktree is removed: the refreshed list no longer names the project.
  const refreshed = inventory([mine])
  api.getWorktreeInventory.mockResolvedValue({
    ...refreshed,
    projects: refreshed.projects.filter((project) => project.projectPath !== OTHER_PROJECT),
  })
  const row = await rowTitled('theirs')
  fireEvent.click(row.getByRole('button', { name: 'Remove theirs' }))
  fireEvent.click(row.getByRole('button', { name: 'Confirm remove theirs' }))

  expect(await rowTitled('mine')).toBeTruthy()
  expect(screen.queryByRole('combobox', { name: 'Project' })).not.toBeInTheDocument()
})

it('cancels a row’s inline confirmation once Free starts removing it', async () => {
  api.getWorktreeInventory.mockResolvedValue(inventory([entry({ path: '/wt/free' })]))
  let refuse: () => void = () => undefined
  api.removeGitWorktree.mockReturnValue(
    new Promise((resolve) => {
      refuse = () => resolve({ ok: false, code: 'dirty-worktree', message: 'It changed.' })
    }),
  )
  renderWithQueryClient(<WorktreesSection />)

  const row = await rowTitled('free')
  fireEvent.click(row.getByRole('button', { name: 'Remove free' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Free about 1.0 MB (1)…' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remove 1 worktree' }))

  expect(await row.findByRole('button', { name: 'Removing free' })).toBeInTheDocument()
  expect(row.queryByRole('button', { name: 'Confirm remove free' })).not.toBeInTheDocument()

  // Free fails for it: the row comes back with Remove, not one click from removal.
  refuse()
  expect(await row.findByRole('button', { name: 'Remove free' })).toBeInTheDocument()
  expect(row.queryByRole('button', { name: 'Confirm remove free' })).not.toBeInTheDocument()
})

it('archives the Sessions of a worktree with changes, and keeps the worktree', async () => {
  const session = {
    sessionId: 'open',
    title: 'Half done',
    archived: false,
    archivedAt: null,
    running: false,
    owner: true,
  }
  api.getWorktreeInventory.mockResolvedValue(
    inventory([
      entry({
        path: '/wt/dirty',
        group: 'in-use',
        sessions: [session],
        uncommittedChangeCount: 2,
        attention: [
          { kind: 'open-sessions', count: 1 },
          { kind: 'uncommitted-changes', count: 2 },
        ],
      }),
    ]),
  )
  api.manageProjectActions.mockImplementation(async (request) =>
    preview(request, { usage: { path: '/wt/dirty', sessions: [session], blockers: [] } }),
  )
  renderWithQueryClient(<WorktreesSection />)

  fireEvent.click(await screen.findByRole('button', { name: /In use/ }))
  fireEvent.click(
    (await rowTitled('Half done')).getByRole('button', { name: 'Archive Sessions Half done…' }),
  )
  const dialog = await screen.findByRole('dialog', { name: 'Archive its Sessions?' })
  expect(dialog).toHaveTextContent('the worktree is kept')
  const confirm = within(dialog).getByRole('button', { name: 'Archive Sessions' })
  await waitFor(() => expect(confirm).toBeEnabled())
  api.archiveAndRemoveWorktree.mockResolvedValue({
    ok: true,
    path: '/wt/dirty',
    message: 'Archived 1 Session. The worktree is kept.',
  })
  fireEvent.click(confirm)

  // Archive only, and no force: the worktree is kept whatever Git finds by now.
  await waitFor(() =>
    expect(api.archiveAndRemoveWorktree).toHaveBeenCalledWith(PROJECT, {
      path: '/wt/dirty',
      sessionIds: ['open'],
      keepWorktree: true,
    }),
  )
  const { useUIStore } = await import('@/shell/ui-store')
  await waitFor(() =>
    expect(useUIStore.getState().toastData).toMatchObject({
      message: 'Archived 1 Session. The worktree is kept.',
      variant: 'success',
    }),
  )
})

// QA round 19 of #610: a worktree removed before its measurement is an answer, not "Measuring…".
it('shows a worktree removed before its measurement as of unknown size', async () => {
  api.getWorktreeInventory.mockResolvedValue(inventory([entry({ path: '/wt/gone' })]))
  api.measureWorktree.mockResolvedValue({ path: '/wt/gone', registered: false })
  renderWithQueryClient(<WorktreesSection />)

  const row = await rowTitled('gone')

  expect(await row.findByText('Size unknown')).toBeInTheDocument()
  expect(row.queryByText('Measuring…')).not.toBeInTheDocument()
})

/*
 * Review C, round 5 of #610: the answer for a worktree Git no longer lists was kept an hour, and
 * its row stayed, "Size unknown", counted as unreadable. The answer now reads the list again,
 * which drops the row, and is stale at once.
 */
it('drops the row of a worktree removed before its measurement', async () => {
  const gone = entry({ path: '/wt/gone' })
  const kept = entry({ path: '/wt/kept' })
  api.getWorktreeInventory
    .mockResolvedValueOnce(inventory([gone, kept]))
    .mockResolvedValue(inventory([kept]))
  api.measureWorktree.mockImplementation(async (_projectPath, path) =>
    path === gone.path ? { path, registered: false } : { path, reclaimableBytes: 1, measuredAt: 1 },
  )
  const view = renderWithQueryClient(<WorktreesSection />)
  await rowTitled('gone')

  await waitFor(() => expect(screen.queryByText('gone')).not.toBeInTheDocument())
  expect(await rowTitled('kept')).toBeTruthy()
  expect(api.getWorktreeInventory).toHaveBeenCalledTimes(2)

  // Kept for no time: a worktree made again at that path is measured anew.
  api.getWorktreeInventory.mockResolvedValue(inventory([gone, kept]))
  api.measureWorktree.mockImplementation(async (_projectPath, path) => ({
    path,
    reclaimableBytes: 1,
    measuredAt: 2,
  }))
  await view.client.invalidateQueries({ queryKey: ['worktree-inventory'] })
  const again = await rowTitled('gone')
  await waitFor(() =>
    expect(api.measureWorktree.mock.calls.filter(([, path]) => path === gone.path)).toHaveLength(2),
  )
  await waitFor(() => expect(again.queryByText('Size unknown')).not.toBeInTheDocument())
})

it('renders cached reclaimable space from inventory immediately without calling measureWorktree', async () => {
  const bytes = 4 * 1024 * 1024
  api.getWorktreeInventory.mockResolvedValue(
    inventory([
      entry({
        path: '/wt/warm',
        reclaimableSpace: { path: '/wt/warm', reclaimableBytes: bytes, measuredAt: 1_000 },
      }),
    ]),
  )
  renderWithQueryClient(<WorktreesSection />)

  const row = await rowTitled('warm')
  expect(row.getByText('Frees about 4.0 MB')).toBeInTheDocument()
  expect(api.measureWorktree).not.toHaveBeenCalled()
})

it('manual Refresh passes refresh: true and keeps existing sizes visible while refreshing', async () => {
  const bytes = 2 * 1024 * 1024
  const warm = entry({
    path: '/wt/warm',
    reclaimableSpace: { path: '/wt/warm', reclaimableBytes: bytes, measuredAt: 1_000 },
  })
  const updated = entry({
    path: '/wt/warm',
    reclaimableSpace: { path: '/wt/warm', reclaimableBytes: bytes * 3, measuredAt: 2_000 },
  })
  api.getWorktreeInventory
    .mockResolvedValueOnce(inventory([warm]))
    .mockResolvedValueOnce({ ...inventory([warm]), refreshing: true })
    .mockResolvedValueOnce({ ...inventory([updated]), refreshing: false })
  renderWithQueryClient(<WorktreesSection />)

  const row = await rowTitled('warm')
  expect(row.getByText('Frees about 2.0 MB')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await waitFor(() => expect(api.getWorktreeInventory).toHaveBeenCalledWith({ refresh: true }))
  expect(await screen.findByRole('button', { name: 'Refreshing…' })).toBeDisabled()
  expect(row.getByText('Frees about 2.0 MB')).toBeInTheDocument()

  // Live Host event streams the updated measurement in place without polling.
  api.emitHostEvent({ kind: 'worktree-inventory-changed', revision: 2 })
  expect(await row.findByText('Frees about 6.0 MB')).toBeInTheDocument()
  expect(await screen.findByRole('button', { name: 'Refresh' })).toBeEnabled()
})
