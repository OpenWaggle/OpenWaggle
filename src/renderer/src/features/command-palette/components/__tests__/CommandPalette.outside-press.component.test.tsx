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

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    listExtensionCommands: vi.fn().mockResolvedValue([]),
    listExtensionContributions: vi.fn().mockResolvedValue({ projectPaths: [], entries: [] }),
    listWagglePresets: vi.fn().mockResolvedValue([]),
  },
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
  ])('with a %s, dismisses the menu and does not send', async (_input, keys) => {
    const user = userEvent.setup()
    await renderPalette()

    await user.pointer({ keys, target: screen.getByRole('button', { name: 'Send' }) })

    expect(dismissedToken()).toBe('test:0:')
    expect(send).not.toHaveBeenCalled()
  })

  it('in the composer, dismisses the menu and leaves focus there, as Escape does', async () => {
    const user = userEvent.setup()
    await renderPalette()
    const composer = screen.getByRole('textbox', { name: 'Message' })
    composer.focus()

    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(dismissedToken()).toBe('test:0:')
    expect(composer).toHaveFocus()
    expect(send).not.toHaveBeenCalled()
  })

  it('leaves a press inside the menu alone', async () => {
    const user = userEvent.setup()
    await renderPalette()

    await user.click(screen.getByRole('menu', { name: 'Slash command menu' }))

    expect(dismissedToken()).toBeNull()
  })
})
