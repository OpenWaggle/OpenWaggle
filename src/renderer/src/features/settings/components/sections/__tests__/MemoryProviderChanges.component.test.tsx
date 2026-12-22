import type { MemoryNotesPage } from '@shared/types/memory-notes-page'
import type { SessionHostEventEnvelope } from '@shared/types/session-host-event'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import { act, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { COMB_ONLY } from './memory-providers.test-support'

const holder = vi.hoisted(() => {
  const value: { api: object } = { api: {} }
  return value
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(holder),
}))

import { MemorySection } from '../MemorySection'

const EMPTY_PAGE: MemoryNotesPage = {
  kind: 'loaded',
  scope: { kind: 'personal' },
  folder: { path: '/Users/me/memory/personal', chosen: false },
  alwaysLoaded: { notes: [], tokens: 0, limitTokens: 800, overLimit: 0 },
  onDemand: [],
  expired: [],
}

type HostEventListener = (event: SessionHostEventEnvelope) => void

function createApi() {
  const listeners = new Set<HostEventListener>()
  const resyncs = new Set<() => void>()
  return {
    listeners,
    resyncs,
    listMemoryNotes: vi.fn(() => Promise.resolve(EMPTY_PAGE)),
    listMemoryProviders: vi.fn(() => Promise.resolve(COMB_ONLY)),
    getMemoryActivityCounts: vi.fn(() =>
      Promise.resolve({ days: 30, saved: 0, undone: 0, deleted: 0, edited: 0 }),
    ),
    onSessionHostEvent: vi.fn((listener: HostEventListener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    onSessionHostResyncRequired: vi.fn((listener: () => void) => {
      resyncs.add(listener)
      return () => resyncs.delete(listener)
    }),
    listExtensionContributions: vi.fn(() => Promise.resolve({ projectPaths: [], entries: [] })),
  }
}

let api = createApi()

beforeEach(() => {
  api = createApi()
  holder.api = api
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, memoryInChats: true } })
})

function hostEvent(payload: object) {
  return fromPartial<SessionHostEventEnvelope>({ payload })
}

it('reads the providers and the notes again when an extension changed them', async () => {
  renderWithQueryClient(<MemorySection />)
  await screen.findByRole('heading', { name: 'Memory' })
  await waitFor(() => expect(api.listMemoryProviders).toHaveBeenCalledTimes(1))
  const notesReads = api.listMemoryNotes.mock.calls.length

  act(() => {
    for (const listener of api.listeners) {
      listener(
        hostEvent({
          kind: 'memory-providers-changed',
          change: 'notes-changed',
          providerKey: 'ext:acme.vault/vault',
        }),
      )
    }
  })

  await waitFor(() => expect(api.listMemoryProviders).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(api.listMemoryNotes.mock.calls.length).toBeGreaterThan(notesReads))
})

it('ignores Host events about something else, and reads again after a resync', async () => {
  renderWithQueryClient(<MemorySection />)
  await waitFor(() => expect(api.listMemoryProviders).toHaveBeenCalledTimes(1))

  act(() => {
    for (const listener of api.listeners) {
      listener(hostEvent({ kind: 'default-thinking-level-changed', level: 'high' }))
    }
  })
  expect(api.listMemoryProviders).toHaveBeenCalledTimes(1)

  act(() => {
    for (const resync of api.resyncs) resync()
  })
  await waitFor(() => expect(api.listMemoryProviders).toHaveBeenCalledTimes(2))
})

it('stops listening when the page closes', async () => {
  const { unmount } = renderWithQueryClient(<MemorySection />)
  await waitFor(() => expect(api.listeners.size).toBe(1))

  unmount()

  expect(api.listeners.size).toBe(0)
  expect(api.resyncs.size).toBe(0)
})

// Round-2 review P3: a burst of notifyChanged events throttles to one trailing refresh (~2 s).
it('throttles rapid memory-providers-changed events with a 2 s trailing refresh', async () => {
  renderWithQueryClient(<MemorySection />)
  await screen.findByRole('heading', { name: 'Memory' })
  await waitFor(() => expect(api.listMemoryProviders).toHaveBeenCalledTimes(1))

  vi.useFakeTimers()
  try {
    const fire = () => {
      for (const listener of api.listeners) {
        listener(
          hostEvent({
            kind: 'memory-providers-changed',
            change: 'notes-changed',
            providerKey: 'ext:acme.vault/vault',
          }),
        )
      }
    }

    // First event fires immediately; three more within 2 s collapse into one trailing refresh.
    act(() => {
      fire()
      fire()
      fire()
      fire()
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(api.listMemoryProviders).toHaveBeenCalledTimes(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1900)
    })
    expect(api.listMemoryProviders).toHaveBeenCalledTimes(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(api.listMemoryProviders).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
  }
})
