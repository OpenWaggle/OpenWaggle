import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GITHUB_STAR_PROMPT_DISMISSED_KEY,
  GITHUB_STAR_PROMPT_IDLE_MS,
  GITHUB_STAR_PROMPT_SENT_KEY,
  GITHUB_STAR_PROMPT_THANKED_MS,
  GITHUB_STAR_PROMPT_URL,
} from '../lib/github-star-prompt-rules'

const mocks = vi.hoisted(() => ({
  checkGithubStar: vi.fn(async () => ({ starred: false })),
  starOpenWaggleRepo: vi.fn(async () => ({ starred: true })),
  updateSettings: vi.fn(async () => ({ ok: true as const })),
  openExternal: vi.fn(async () => undefined),
  isPopOutWindow: vi.fn(() => false),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    checkGithubStar: mocks.checkGithubStar,
    starOpenWaggleRepo: mocks.starOpenWaggleRepo,
    updateSettings: mocks.updateSettings,
    openExternal: mocks.openExternal,
  },
}))

vi.mock('@/shared/lib/window-role', () => ({
  isPopOutWindow: mocks.isPopOutWindow,
}))

interface TestSetupOptions {
  readonly sent?: number
  readonly localDismissed?: boolean
  readonly settingsDismissed?: boolean
  readonly settingsLoaded?: boolean
  readonly settingsLoadError?: string | null
  readonly storageWritable?: boolean
  readonly alreadyStarred?: boolean
  readonly starWorks?: boolean
  readonly popOut?: boolean
}

function createEnvironment(options: TestSetupOptions = {}) {
  const {
    sent = 0,
    localDismissed = false,
    storageWritable = true,
    alreadyStarred = false,
    starWorks = true,
    popOut = false,
  } = options

  mocks.checkGithubStar.mockReset().mockResolvedValue({ starred: alreadyStarred })
  mocks.starOpenWaggleRepo.mockReset().mockResolvedValue({ starred: starWorks })
  mocks.updateSettings.mockReset().mockResolvedValue({ ok: true as const })
  mocks.openExternal.mockReset().mockResolvedValue(undefined)
  mocks.isPopOutWindow.mockReset().mockReturnValue(popOut)

  const store = new Map<string, string>()
  if (sent > 0) store.set(GITHUB_STAR_PROMPT_SENT_KEY, String(sent))
  if (localDismissed) store.set(GITHUB_STAR_PROMPT_DISMISSED_KEY, 'true')

  const events = new EventTarget()
  const page: {
    focused: boolean
    activeElement: { matches: (selector: string) => boolean } | null
  } = {
    focused: true,
    activeElement: null,
  }

  vi.stubGlobal('document', {
    hasFocus: () => page.focused,
    get activeElement() {
      return page.activeElement
    },
  })
  vi.stubGlobal('window', {
    location: { protocol: 'http:' },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (!storageWritable) throw new Error('QuotaExceededError')
        store.set(key, value)
      },
    },
  })

  return { store, events, page }
}

async function startSession(options: TestSetupOptions = {}) {
  vi.resetModules()
  const [{ usePreferencesStore }, controller, { useUIStore }] = await Promise.all([
    import('@/features/settings/state'),
    import('../lib/github-star-prompt-controller'),
    import('@/shell/ui-store'),
  ])

  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      githubStarPromptDismissed: options.settingsDismissed ?? false,
    },
    isLoaded: options.settingsLoaded ?? true,
    loadError: options.settingsLoadError ?? null,
  })
  useUIStore.getState().setGitHubStarPromptPhase('hidden')

  return {
    usePreferencesStore,
    phase: () => useUIStore.getState().githubStarPromptPhase,
    controller,
    sendAndWaitIdle: async () => {
      const pending = controller.recordPromptSent()
      await vi.advanceTimersByTimeAsync(GITHUB_STAR_PROMPT_IDLE_MS)
      await pending
    },
  }
}

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('github star prompt controller', () => {
  it('asks after five prompts, once per session, and never again once dismissed', async () => {
    vi.useFakeTimers()
    const { store } = createEnvironment()

    let session = await startSession()
    for (let count = 0; count < 5; count += 1) {
      await session.sendAndWaitIdle()
    }
    expect(session.phase()).toBe('hidden')
    expect(mocks.checkGithubStar).not.toHaveBeenCalled()

    await session.sendAndWaitIdle()
    expect(session.phase()).toBe('prompt')
    expect(mocks.checkGithubStar).toHaveBeenCalledOnce()

    // Another prompt in the same session does not re-check.
    await session.sendAndWaitIdle()
    expect(mocks.checkGithubStar).toHaveBeenCalledOnce()

    // Reloading without dismissing asks again on the next prompt.
    session = await startSession()
    await session.sendAndWaitIdle()
    expect(session.phase()).toBe('prompt')

    // Dismissing persists to both localStorage and Settings.
    session.controller.dismissGitHubStarPrompt()
    await vi.advanceTimersByTimeAsync(0)
    expect(session.phase()).toBe('hidden')
    expect(store.get(GITHUB_STAR_PROMPT_DISMISSED_KEY)).toBe('true')
    expect(mocks.updateSettings).toHaveBeenCalledWith({ githubStarPromptDismissed: true })

    // Even if localStorage is cleared, persisted Settings prevents asking again.
    store.delete(GITHUB_STAR_PROMPT_DISMISSED_KEY)
    session = await startSession({ settingsDismissed: true })
    await session.sendAndWaitIdle()
    expect(session.phase()).toBe('hidden')
    expect(mocks.checkGithubStar).toHaveBeenCalledTimes(2)
  })

  it('silently dismisses when the repo is already starred on GitHub', async () => {
    vi.useFakeTimers()
    const { store } = createEnvironment({ sent: 5, alreadyStarred: true })
    const session = await startSession()

    await session.sendAndWaitIdle()

    expect(session.phase()).toBe('hidden')
    expect(store.get(GITHUB_STAR_PROMPT_DISMISSED_KEY)).toBe('true')
    expect(mocks.updateSettings).toHaveBeenCalledWith({ githubStarPromptDismissed: true })
  })

  it('waits for idle input and focus before showing the prompt', async () => {
    vi.useFakeTimers()
    const { events, page } = createEnvironment({ sent: 5 })
    const session = await startSession()

    const pending = session.controller.recordPromptSent()
    await vi.advanceTimersByTimeAsync(GITHUB_STAR_PROMPT_IDLE_MS - 1_000)
    expect(session.phase()).toBe('hidden')

    // Activity resets the idle timer.
    events.dispatchEvent(new Event('keydown'))
    await vi.advanceTimersByTimeAsync(GITHUB_STAR_PROMPT_IDLE_MS - 1_000)
    expect(session.phase()).toBe('hidden')

    // Unfocused window does not show the prompt until focus returns and idles.
    page.focused = false
    await vi.advanceTimersByTimeAsync(2_000)
    expect(session.phase()).toBe('hidden')

    page.focused = true
    events.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(GITHUB_STAR_PROMPT_IDLE_MS)
    await pending
    expect(session.phase()).toBe('prompt')
  })

  it('stars in place, shows thank-you for five seconds, and records dismissal', async () => {
    vi.useFakeTimers()
    const { store } = createEnvironment({ sent: 5, starWorks: true })
    const session = await startSession()

    await session.sendAndWaitIdle()
    const outcome = await session.controller.starOpenWaggleFromPrompt()

    expect(outcome).toBe('starred')
    expect(session.phase()).toBe('thanked')
    expect(store.get(GITHUB_STAR_PROMPT_DISMISSED_KEY)).toBe('true')
    expect(mocks.updateSettings).toHaveBeenCalledWith({ githubStarPromptDismissed: true })
    expect(mocks.openExternal).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(GITHUB_STAR_PROMPT_THANKED_MS)
    expect(session.phase()).toBe('hidden')
  })

  it('falls back to opening GitHub in the browser when starring fails', async () => {
    vi.useFakeTimers()
    createEnvironment({ sent: 5, starWorks: false })
    const session = await startSession()

    await session.sendAndWaitIdle()
    const outcome = await session.controller.starOpenWaggleFromPrompt()

    expect(outcome).toBe('opened-external')
    expect(session.phase()).toBe('hidden')
    expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith(GITHUB_STAR_PROMPT_URL)
    expect(mocks.updateSettings).toHaveBeenCalledWith({ githubStarPromptDismissed: true })
  })

  it('syncs dismissal across windows and closes an open prompt', async () => {
    vi.useFakeTimers()
    createEnvironment({ sent: 5 })
    const session = await startSession()
    const stopSync = session.controller.startGitHubStarPromptSync()

    await session.sendAndWaitIdle()
    expect(session.phase()).toBe('prompt')

    session.usePreferencesStore.setState((state) => ({
      settings: { ...state.settings, githubStarPromptDismissed: true },
    }))
    expect(session.phase()).toBe('hidden')

    stopSync()
  })

  it('never asks when localStorage is unavailable or in a pop-out window', async () => {
    vi.useFakeTimers()
    createEnvironment({ sent: 10, storageWritable: false })
    let session = await startSession()
    await session.sendAndWaitIdle()
    expect(session.phase()).toBe('hidden')

    createEnvironment({ sent: 5, popOut: true })
    session = await startSession()
    await session.sendAndWaitIdle()
    expect(session.phase()).toBe('hidden')
    expect(mocks.checkGithubStar).not.toHaveBeenCalled()
  })
})
