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
      listUnopenedSecrets:
        vi.fn<() => Promise<{ webSearchKeys: readonly string[]; mcpSecrets: readonly string[] }>>(),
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
  mocks.api.listUnopenedSecrets.mockResolvedValue({ webSearchKeys: [], mcpSecrets: [] })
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
  it('has one control each, with the ADR 0077 defaults', async () => {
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

  // Only the service rows said why a removal failed: Datalab has none, and Gemini's is up in
  // Search with, so a failed removal from PDFs re-enabled Remove with no message beside it. Gemini
  // is both a service and a PDF reader, so then its message showed twice on the page.
  it.each([
    ['PDFs', 'datalab', 'Datalab'],
    ['PDFs', 'gemini', 'Gemini'],
    ['Search with', 'gemini', 'Gemini'],
  ] as const)(
    'says once, under %s, why the %s key could not be removed',
    async (where, reader, name) => {
      useSettings({ pdf: reader }, [reader])
      mocks.api.removeWebSearchKey.mockRejectedValue(
        new Error(
          `OpenWaggle could not remove the ${name} key. The system keychain is locked or not available.`,
        ),
      )
      await openAdvanced()
      // A service with a saved key is listed in Search with once the saved keys load.
      await screen.findAllByRole('button', { name: `Remove ${name} key` })
      const row = () => (where === 'PDFs' ? pdfRow() : serviceRow(name))

      fireEvent.click(within(row()).getByRole('button', { name: `Remove ${name} key` }))

      expect(await within(row()).findByRole('alert')).toHaveTextContent(
        `OpenWaggle could not remove the ${name} key. The system keychain is locked`,
      )
      expect(screen.getAllByRole('alert')).toHaveLength(1)
      expect(within(row()).getByText('Key saved')).toBeInTheDocument()
    },
  )

  it('says video is ready once Gemini can be used', async () => {
    useSettings({ browserSignIn: true })
    await openAdvanced()

    expect(screen.getByText('Ready')).toBeInTheDocument()
  })

  it('orders the services Automatic tries: a service with a key ahead of DuckDuckGo, the other free ones unchecked', async () => {
    useSettings({}, ['brave'])
    await openAdvanced()
    await screen.findByRole('checkbox', { name: /Brave Search/u })
    const order = screen.getByRole('list')
    expect(
      within(order)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1Exa', '2Brave Search', '3DuckDuckGo', 'AnySearch', 'Keenable'])
    expect(within(order).getByRole('checkbox', { name: /DuckDuckGo/u })).toBeChecked()
    expect(within(order).getByRole('checkbox', { name: /AnySearch/u })).not.toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: 'Move Brave Search up' }))

    expect(lastSaved()?.order.slice(0, 2)).toEqual([
      { service: 'brave', on: true },
      { service: 'exa', on: true },
    ])
  })

  it('tries Exa, then DuckDuckGo, until you uncheck one', async () => {
    await openAdvanced()
    const order = screen.getByRole('list')
    expect(
      within(order)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1Exa', '2DuckDuckGo', 'AnySearch', 'Keenable'])

    fireEvent.click(within(order).getByRole('checkbox', { name: /DuckDuckGo/u }))

    expect(lastSaved()?.order.slice(0, 2)).toEqual([
      { service: 'exa', on: true },
      { service: 'duckduckgo', on: false },
    ])
  })

  // Saved after the list, a service whose key was removed came back behind DuckDuckGo.
  it.each([
    [
      'checking AnySearch',
      () => fireEvent.click(screen.getByRole('checkbox', { name: /AnySearch/u })),
      ['exa+', 'brave+', 'duckduckgo+', 'anysearch+', 'keenable-'],
    ],
    [
      'unchecking DuckDuckGo',
      () => fireEvent.click(screen.getByRole('checkbox', { name: /DuckDuckGo/u })),
      ['exa+', 'brave+', 'duckduckgo-', 'anysearch-', 'keenable-'],
    ],
    [
      'moving DuckDuckGo up',
      () => fireEvent.click(screen.getByRole('button', { name: 'Move DuckDuckGo up' })),
      ['duckduckgo+', 'exa+', 'brave+', 'anysearch-', 'keenable-'],
    ],
    [
      'moving Exa down',
      () => fireEvent.click(screen.getByRole('button', { name: 'Move Exa down' })),
      ['duckduckgo+', 'exa+', 'brave+', 'anysearch-', 'keenable-'],
    ],
  ] satisfies readonly (readonly [string, () => void, readonly string[]])[])(
    'keeps a service whose key was removed ahead of the no-key services the order ends with, after %s',
    async (_edit, change, expected) => {
      useSettings({
        order: [
          { service: 'exa', on: true },
          { service: 'brave', on: true },
          { service: 'duckduckgo', on: true },
        ],
      })
      await openAdvanced()
      expect(screen.queryByRole('checkbox', { name: /Brave Search/u })).not.toBeInTheDocument()

      change()

      expect(lastSaved()?.order.map((entry) => `${entry.service}${entry.on ? '+' : '-'}`)).toEqual(
        expected,
      )
    },
  )

  it('never leaves Automatic without a service to try', async () => {
    useSettings({
      order: [
        { service: 'exa', on: true },
        { service: 'duckduckgo', on: false },
      ],
    })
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

function serviceRow(name: string) {
  const radio = screen.getByRole('radio', { name: new RegExp(`^${name}`, 'u') })
  const row = radio.closest('[data-web-search-service]')
  if (!(row instanceof HTMLElement)) throw new Error(`No row for ${name}`)
  return row
}

function pdfRow() {
  const row = screen.getByRole('combobox', { name: 'PDFs' }).closest('[data-web-search-setting]')
  if (!(row instanceof HTMLElement)) throw new Error('No PDFs row')
  return row
}
