import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state'
import { usePreferencesStore } from '@/features/settings/state'
import { Button } from '@/shared/ui/Button'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { CommandPalette } from '../CommandPalette'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    listExtensionCommands: vi.fn().mockResolvedValue([]),
    listExtensionContributions: vi.fn().mockResolvedValue({ projectPaths: [], entries: [] }),
    listWagglePresets: vi.fn().mockResolvedValue([]),
  }),
}))

const send = vi.fn()

/** The slash menu over the composer, as typing `/` opens it, in a real router. */
function renderPalette() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderInMemoryRouter(
    <QueryClientProvider client={queryClient}>
      <CommandPalette slashSkills={[]} onSelectSkill={vi.fn()} onStartWaggle={vi.fn()} />
      <textarea aria-label="Message" defaultValue="/" />
      <Button variant="unstyled" onClick={send}>
        Send
      </Button>
    </QueryClientProvider>,
  )
}

function dismissedToken() {
  return useComposerStore.getState().dismissedSlashToken
}

// Typing `/` opens the menu, not a press, so a press elsewhere is not meant for it: it closes the
// menu and acts, as it does with the `@` list.
describe('a press outside the slash command menu', () => {
  beforeEach(() => {
    send.mockReset()
    useChatStore.setState(useChatStore.getInitialState(), true)
    useComposerStore.setState(useComposerStore.getInitialState())
    useComposerStore.setState({
      input: '/',
      cursorIndex: 1,
      activeSlashCommand: { query: '', token: 'test:0:' },
    })
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, projectPath: '/tmp/project' },
      isLoaded: true,
      loadError: null,
    })
  })

  it.each([
    ['mouse', '[MouseLeft]'],
    ['touch', '[TouchA]'],
  ])('with a %s on Send, dismisses the menu and sends', async (_input, keys) => {
    const user = userEvent.setup()
    await renderPalette()

    await user.pointer({ keys, target: screen.getByRole('button', { name: 'Send' }) })

    expect(dismissedToken()).toBe('test:0:')
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('in the editor, dismisses the menu and leaves the press to the editor', async () => {
    const user = userEvent.setup()
    await renderPalette()
    const composer = screen.getByRole('textbox', { name: 'Message' })

    await user.click(composer)

    expect(dismissedToken()).toBe('test:0:')
    expect(composer).toHaveFocus()
  })

  it('leaves a press inside the menu alone', async () => {
    const user = userEvent.setup()
    await renderPalette()

    await user.click(screen.getByRole('menu', { name: 'Slash command menu' }))

    expect(dismissedToken()).toBeNull()
  })
})
