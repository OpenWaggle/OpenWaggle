import {
  DEFAULT_WEB_SEARCH_SETTINGS,
  type WebSearchSettings,
} from '@shared/types/web-search-settings'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = await vi.hoisted(async () => {
  const { DEFAULT_WEB_SEARCH_SETTINGS: defaults } =
    await import('@shared/types/web-search-settings')
  return {
    api: {
      listWebSearchKeys: vi.fn<() => Promise<readonly string[]>>(),
      saveWebSearchKey:
        vi.fn<(input: { service: string; key: string }) => Promise<readonly string[]>>(),
      removeWebSearchKey: vi.fn<(service: string) => Promise<readonly string[]>>(),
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

beforeEach(() => {
  vi.clearAllMocks()
  mocks.preferences.setWebSearch.mockResolvedValue()
  useSettings()
})

describe('Settings > Web search', () => {
  it('is on, searches automatically with Exa, and says where a search goes', async () => {
    renderWithQueryClient(<WebSearchSection />)

    expect(screen.getByRole('heading', { name: 'Web search' })).toBeInTheDocument()
    expect(
      screen.getByText(
        'The agent can search the web and read pages, in chats and in project sessions.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Web search' })).toBeChecked()
    expect(screen.getByRole('radio', { name: /^Automatic/u })).toBeChecked()
    expect(
      screen.getByText(
        'OpenAI when your model runs on a ChatGPT sign-in. Otherwise Exa. Using Exa now.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Each search sends your question to the service in use. Pages are read on this computer.',
      ),
    ).toBeInTheDocument()
    expect(await screen.findAllByRole('button', { name: 'Add key' })).toHaveLength(5)
  })

  it.each([
    ['checked', true, 'Tries Exa, then OpenAI. Using Exa now.'],
    [
      'unchecked',
      false,
      'OpenAI when your model runs on a ChatGPT sign-in. Otherwise Exa. Using Exa now.',
    ],
  ])(
    'says where Automatic searches with an OpenAI key and OpenAI %s in the order',
    async (_label, checked, description) => {
      useSettings(
        {
          order: [
            { service: 'exa', on: true },
            { service: 'openai', on: checked },
          ],
        },
        ['openai'],
      )
      renderWithQueryClient(<WebSearchSection />)

      await waitFor(() => expect(screen.getByRole('radio', { name: /^OpenAI/u })).toBeEnabled())
      expect(screen.getByText(description)).toBeInTheDocument()
    },
  )

  it('turns web search off for the next message', () => {
    renderWithQueryClient(<WebSearchSection />)

    fireEvent.click(screen.getByRole('switch', { name: 'Web search' }))

    expect(lastSaved()).toMatchObject({ enabled: false })
  })

  it('greys out every choice while web search is off', () => {
    useSettings({ enabled: false })
    renderWithQueryClient(<WebSearchSection />)

    expect(screen.getByText('Off')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^Automatic/u })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Advanced' })).toBeDisabled()
  })

  it('cannot use a service that needs a key until a key is saved, and never shows the key again', async () => {
    mocks.api.saveWebSearchKey.mockResolvedValue(['brave'])
    renderWithQueryClient(<WebSearchSection />)
    const brave = screen.getByRole('radio', { name: /^Brave Search/u })
    expect(brave).toBeDisabled()
    expect(within(serviceRow('Brave Search')).getByText('Needs a key.')).toBeInTheDocument()

    fireEvent.click(
      await within(serviceRow('Brave Search')).findByRole('button', { name: 'Add key' }),
    )
    const input = screen.getByLabelText('Brave Search key')
    expect(input).toHaveAttribute('type', 'password')
    fireEvent.change(input, { target: { value: ' brave-secret ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(brave).toBeEnabled())
    expect(mocks.api.saveWebSearchKey).toHaveBeenCalledWith({
      service: 'brave',
      key: 'brave-secret',
    })
    expect(within(serviceRow('Brave Search')).getByText('Ready.')).toBeInTheDocument()
    expect(within(serviceRow('Brave Search')).getByText('Key saved')).toBeInTheDocument()
    expect(screen.queryByDisplayValue(/brave-secret/u)).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('brave-secret')

    fireEvent.click(brave)
    expect(lastSaved()).toMatchObject({ service: 'brave' })
  })

  it('removes a key, and goes back to Automatic when that service was chosen', async () => {
    useSettings({ service: 'brave' }, ['brave'])
    mocks.api.removeWebSearchKey.mockResolvedValue([])
    renderWithQueryClient(<WebSearchSection />)

    fireEvent.click(
      await within(serviceRow('Brave Search')).findByRole('button', {
        name: 'Remove Brave Search key',
      }),
    )

    await waitFor(() => expect(mocks.api.removeWebSearchKey).toHaveBeenCalledWith('brave'))
    expect(lastSaved()).toMatchObject({ service: 'auto' })
    expect(
      await within(serviceRow('Brave Search')).findByRole('button', { name: 'Add key' }),
    ).toBeInTheDocument()
  })

  it('says why a key could not be saved', async () => {
    mocks.api.saveWebSearchKey.mockRejectedValue(
      new Error(
        'OpenWaggle could not save the Tavily key. The system keychain is locked or not available.',
      ),
    )
    renderWithQueryClient(<WebSearchSection />)

    fireEvent.click(await within(serviceRow('Tavily')).findByRole('button', { name: 'Add key' }))
    fireEvent.change(screen.getByLabelText('Tavily key'), { target: { value: 'k' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('The system keychain is locked')
  })

  it('says why a key could not be removed, and that it is still saved', async () => {
    useSettings({}, ['brave'])
    mocks.api.removeWebSearchKey.mockRejectedValue(
      new Error(
        'OpenWaggle could not remove the Brave Search key. The system keychain is locked or not available.',
      ),
    )
    renderWithQueryClient(<WebSearchSection />)

    fireEvent.click(
      await within(serviceRow('Brave Search')).findByRole('button', {
        name: 'Remove Brave Search key',
      }),
    )

    expect(await within(serviceRow('Brave Search')).findByRole('alert')).toHaveTextContent(
      'OpenWaggle could not remove the Brave Search key. The system keychain is locked',
    )
    expect(within(serviceRow('Brave Search')).getByText('Key saved')).toBeInTheDocument()
  })

  it('keeps the other services behind N more services', () => {
    renderWithQueryClient(<WebSearchSection />)
    expect(screen.queryByRole('radio', { name: /^DuckDuckGo/u })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '22 more services' }))

    expect(screen.getByRole('radio', { name: /^DuckDuckGo/u })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Fewer services' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })
})

function serviceRow(name: string) {
  const radio = screen.getByRole('radio', { name: new RegExp(`^${name}`, 'u') })
  const row = radio.closest('[data-web-search-service]')
  if (!(row instanceof HTMLElement)) throw new Error(`No row for ${name}`)
  return row
}
