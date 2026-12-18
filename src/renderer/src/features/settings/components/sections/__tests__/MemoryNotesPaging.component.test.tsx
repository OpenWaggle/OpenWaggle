import type { MemoryNotesPage, MemoryNoteView } from '@shared/types/memory-notes-page'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const NOW = Date.now()

const holder = vi.hoisted(() => {
  const value: { api: object } = { api: {} }
  return value
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(holder),
}))

import { MemorySection } from '../MemorySection'

function userPage(index: number) {
  const view: MemoryNoteView = {
    id: `p_${String(index)}`,
    environmentId: '',
    text: `Page ${String(index)}`,
    details: 'A short preview of the page.',
    load: 'on-demand',
    createdAt: NOW,
    updatedAt: NOW,
    generatedBy: 'user',
    readOnly: true,
    tokens: 12,
    source: { kind: 'none' },
  }
  return view
}

function vaultPage(pages: number) {
  const page: MemoryNotesPage = {
    kind: 'loaded',
    scope: { kind: 'personal' },
    folder: null,
    alwaysLoaded: { notes: [], tokens: 0, limitTokens: 800, overLimit: 0 },
    onDemand: Array.from({ length: pages }, (_, index) => userPage(index)),
    expired: [],
  }
  return page
}

beforeEach(() => {
  holder.api = {
    listMemoryNotes: vi.fn(() => Promise.resolve(vaultPage(450))),
    getMemoryActivityCounts: vi.fn(() =>
      Promise.resolve({ days: 30, saved: 0, undone: 0, deleted: 0, edited: 0 }),
    ),
    updateSettings: vi.fn(() => Promise.resolve({ ok: true } as const)),
  }
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, memoryInChats: true } })
})

// PR #650 review: a vault of thousands of pages rendered every row at once.
it('shows the first 200 notes of a group, and 200 more at each Show more', async () => {
  renderWithQueryClient(<MemorySection />)

  const onDemand = await screen.findByRole('region', { name: 'On demand' })
  const rows = () => within(onDemand).getAllByRole('listitem')
  expect(rows()).toHaveLength(200)
  expect(within(onDemand).getByText('450 notes · the agent finds them by searching')).toBeVisible()

  fireEvent.click(within(onDemand).getByRole('button', { name: 'Show 200 more' }))
  expect(rows()).toHaveLength(400)

  fireEvent.click(within(onDemand).getByRole('button', { name: 'Show 50 more' }))
  expect(rows()).toHaveLength(450)
  expect(within(onDemand).queryByRole('button', { name: /^Show \d+ more$/ })).toBeNull()
})
