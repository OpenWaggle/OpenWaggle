import {
  DEFAULT_WEB_SEARCH_SETTINGS,
  type WebSearchSettings,
} from '@shared/types/web-search-settings'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = await vi.hoisted(async () => {
  const { DEFAULT_WEB_SEARCH_SETTINGS: defaults } =
    await import('@shared/types/web-search-settings')
  return {
    api: {
      listWebSearchKeys: vi.fn<() => Promise<readonly string[]>>(),
      saveWebSearchKey: vi.fn(),
      removeWebSearchKey: vi.fn(),
    },
    preferences: {
      settings: { webSearch: defaults },
      setWebSearch: vi.fn<(value: WebSearchSettings) => Promise<void>>(),
    },
  }
})
vi.mock('@/features/settings/state/preferences-store', () => ({
  usePreferencesStore: (select: (value: unknown) => unknown) => select(mocks.preferences),
}))
vi.mock('@/shared/lib/ipc', () => ({ api: mocks.api }))

import { WebSearchSection } from '../sections/WebSearchSection'

function useSettings(change: Partial<WebSearchSettings> = {}, keys: readonly string[] = []) {
  mocks.preferences.settings.webSearch = { ...DEFAULT_WEB_SEARCH_SETTINGS, ...change }
  mocks.api.listWebSearchKeys.mockResolvedValue(keys)
}

function lastSaved() {
  return mocks.preferences.setWebSearch.mock.lastCall?.[0]
}

async function openAdvanced() {
  renderWithQueryClient(<WebSearchSection />)
  fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
  await screen.findByText('Order for Automatic')
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.preferences.setWebSearch.mockResolvedValue()
  useSettings()
})

describe('Settings > Web search > Advanced', () => {
  it('has one control each, with the ADR 0076 defaults', async () => {
    await openAdvanced()

    expect(screen.getByRole('combobox', { name: 'PDFs' })).toHaveValue('local')
    expect(screen.getByRole('switch', { name: 'Pages that refuse a visit' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'GitHub links' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'YouTube and video' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'Browser sign-in for Gemini' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'Summaries' })).not.toBeChecked()
    expect(screen.getByText('Needs Gemini')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add service' })).toBeInTheDocument()
  })

  it('saves each switch', async () => {
    await openAdvanced()

    fireEvent.click(screen.getByRole('switch', { name: 'Summaries' }))
    expect(lastSaved()).toMatchObject({ summaries: true })
    fireEvent.change(screen.getByRole('combobox', { name: 'PDFs' }), {
      target: { value: 'gemini' },
    })
    expect(lastSaved()).toMatchObject({ pdf: 'gemini' })
  })

  it('says video is ready once Gemini can be used', async () => {
    useSettings({ browserSignIn: true })
    await openAdvanced()

    expect(screen.getByText('Ready')).toBeInTheDocument()
  })

  it('orders the services Automatic tries, with the free ones that need no key unchecked', async () => {
    useSettings({}, ['brave'])
    await openAdvanced()
    await screen.findByRole('checkbox', { name: /Brave Search/u })
    const order = screen.getByRole('list')
    expect(
      within(order)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1Exa', '2Brave Search', 'DuckDuckGo', 'AnySearch', 'Keenable'])
    expect(within(order).getByRole('checkbox', { name: /DuckDuckGo/u })).not.toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: 'Move Brave Search up' }))

    expect(lastSaved()?.order.slice(0, 2)).toEqual([
      { service: 'brave', on: true },
      { service: 'exa', on: true },
    ])
  })

  it('never leaves Automatic without a service to try', async () => {
    await openAdvanced()

    expect(screen.getByRole('checkbox', { name: /Exa/u })).toBeDisabled()
  })

  it('adds your own search service, first checking its address', async () => {
    await openAdvanced()
    fireEvent.click(screen.getByRole('button', { name: 'Add service' }))
    fireEvent.change(screen.getByLabelText('Service name'), { target: { value: 'Intranet' } })
    fireEvent.change(screen.getByLabelText('Service address'), {
      target: { value: 'http://search.example.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByRole('alert')).toHaveTextContent('https://')
    expect(mocks.preferences.setWebSearch).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Service address'), {
      target: { value: 'https://search.example.com/api' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    const saved = lastSaved()
    expect(saved?.customServices).toEqual([
      {
        id: expect.stringMatching(/^custom-/u),
        name: 'Intranet',
        url: 'https://search.example.com/api',
      },
    ])
    expect(saved?.order.at(-1)).toEqual({ service: saved?.customServices[0]?.id, on: true })
  })
})
