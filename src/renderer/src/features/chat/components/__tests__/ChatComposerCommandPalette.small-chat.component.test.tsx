import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChatComposerCommandPalette } from '../ChatComposerCommandPalette'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    listExtensionCommands: vi.fn().mockResolvedValue([]),
    listExtensionContributions: vi.fn().mockResolvedValue({ projectPaths: [], entries: [] }),
    listWagglePresets: vi.fn().mockResolvedValue([]),
  }),
}))

describe('the slash menu above the composer in a small chat', () => {
  beforeEach(() => {
    useComposerStore.setState(useComposerStore.getInitialState())
    useComposerStore.setState({
      input: '/',
      cursorIndex: 1,
      activeSlashCommand: { query: '', token: 'test:0:' },
    })
  })

  // The layout check found the composer's frame giving way with the menu, and the pop-out at 125%
  // 420 x 400 pushed 27px of the composer out of the window.
  it('gives way before the composer, its own column shrinking first', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await renderInMemoryRouter(
      <QueryClientProvider client={queryClient}>
        <ChatComposerCommandPalette
          onCloneToNewSession={vi.fn()}
          onForkToNewSession={vi.fn()}
          onSelectSkill={vi.fn()}
          onStartWaggle={vi.fn()}
          open
          slashSkills={[]}
        />
      </QueryClientProvider>,
    )

    const menu = await screen.findByRole('menu', { name: 'Slash command menu' })
    expect(menu.parentElement).toHaveClass('chat-small:min-h-0', 'chat-small:shrink-1000')
  })
})
