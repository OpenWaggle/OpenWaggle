/** Fixtures shared by the Settings > Memory provider and vault component tests (#622). */
import type {
  MemoryFolderPurpose,
  MemoryNotesCopyReport,
  MemoryNotesCopyRequest,
  MemoryNotesPage,
  MemoryNoteView,
  MemoryProviderNotesCount,
} from '@shared/types/memory-notes-page'
import type { IpcCoreInvokeChannelMap } from '@shared/types/ipc-invoke-core'
import type { MemoryProviderChoice } from '@shared/types/memory'
import { DEFAULT_MEMORY_VAULT_SETTINGS } from '@shared/types/memory'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen, within } from '@testing-library/react'
import { vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'

type SettingsUpdateResult = IpcCoreInvokeChannelMap['settings:update']['return']

export const VAULT = '/Users/me/Notes'
const NOW = Date.now()

export const USER_PAGE: MemoryNoteView = {
  id: 'p_travel',
  environmentId: '',
  text: 'Travel',
  details: 'Window seat, always.',
  load: 'always',
  createdAt: NOW,
  updatedAt: NOW,
  generatedBy: 'user',
  readOnly: true,
  tokens: 9,
  source: { kind: 'none' },
}
export const AGENT_PAGE: MemoryNoteView = {
  id: 'n_spanish',
  environmentId: 'env-home',
  text: 'Answers in Spanish',
  load: 'on-demand',
  createdAt: NOW,
  updatedAt: NOW,
  generatedBy: 'agent',
  tokens: 9,
  source: { kind: 'none' },
}

export const JOURNAL_PAGE: MemoryNoteView = {
  ...USER_PAGE,
  id: 'p_monday',
  text: 'Monday',
  details: 'Long walk.',
  load: 'on-demand',
  pageFolder: 'Journal',
}

export function page(notes: { always: MemoryNoteView[]; onDemand: MemoryNoteView[] }) {
  const loaded: MemoryNotesPage = {
    kind: 'loaded',
    scope: { kind: 'personal' },
    folder: { path: '/data/memory/personal', chosen: false },
    alwaysLoaded: { notes: notes.always, tokens: 9, limitTokens: 800, overLimit: 0 },
    onDemand: notes.onDemand,
    expired: [],
  }
  return loaded
}

const REPORT: MemoryNotesCopyReport = {
  copied: 2,
  skipped: 1,
  failed: [{ noteId: 'n_bad', text: 'Booking QX7K2P', reason: 'The disk is full.' }],
  unpinned: [{ noteId: 'n_long', text: 'A long pinned note' }],
  unread: [],
}

export function createApi() {
  return {
    listMemoryNotes: vi.fn<() => Promise<MemoryNotesPage>>(() =>
      Promise.resolve(page({ always: [], onDemand: [] })),
    ),
    manageMemoryNotes: vi.fn(() => Promise.resolve({ kind: 'done' } as const)),
    getMemoryActivityCounts: vi.fn(() =>
      Promise.resolve({ days: 30, saved: 0, undone: 0, deleted: 0, edited: 0 }),
    ),
    getMemoryProviderNotesCount: vi.fn<
      (choice: MemoryProviderChoice) => Promise<MemoryProviderNotesCount>
    >(() => Promise.resolve({ kind: 'counted', notes: 3 })),
    copyMemoryNotes: vi.fn<(request: MemoryNotesCopyRequest) => Promise<MemoryNotesCopyReport>>(
      () => Promise.resolve(REPORT),
    ),
    selectMemoryFolder: vi.fn<(purpose?: MemoryFolderPurpose) => Promise<string | null>>(() =>
      Promise.resolve(VAULT),
    ),
    updateSettings: vi.fn<() => Promise<SettingsUpdateResult>>(() => Promise.resolve({ ok: true })),
    openPath: vi.fn(() => Promise.resolve(undefined)),
    getHomeDirectory: vi.fn(() => '/Users/me'),
  }
}

export function useVault(folder: string | null, excludedFolders: string[] = []) {
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      memoryProvider: 'vault',
      memoryVault: { ...DEFAULT_MEMORY_VAULT_SETTINGS, folder, excludedFolders },
    },
  })
}

export function option(name: string) {
  const picker = screen.getByRole('radiogroup', { name: 'Where notes are kept' })
  return within(picker).getByRole('radio', { name: new RegExp(name) })
}
