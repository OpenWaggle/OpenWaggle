import { BASE_TEN } from '@shared/constants/math'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { isPopOutWindow } from '@/shared/lib/window-role'
import { useUIStore } from '@/shell/ui-store'
import {
  asksAfterPrompts,
  GITHUB_STAR_PROMPT_DISMISSED_KEY,
  GITHUB_STAR_PROMPT_IDLE_MS,
  GITHUB_STAR_PROMPT_SENT_KEY,
  GITHUB_STAR_PROMPT_THANKED_MS,
  GITHUB_STAR_PROMPT_URL,
  isStarPromptDismissed,
} from './github-star-prompt-rules'

const logger = createRendererLogger('github-star-prompt')

// User-driven actions (send, navigate, type, scroll) start with one of these; touch fires pointerdown.
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'focus'] as const

let shownThisSession = false
let promptCheckInFlight = false
// Holds the dismissal when no persistent store can save it.
let dismissedThisSession = false
let settingsWriteInFlight = false
let thankedTimer: ReturnType<typeof setTimeout> | null = null

function readLocalStorageDismissed() {
  try {
    return window.localStorage.getItem(GITHUB_STAR_PROMPT_DISMISSED_KEY) === 'true'
  } catch {
    return false
  }
}

function readSentCount() {
  const raw = window.localStorage.getItem(GITHUB_STAR_PROMPT_SENT_KEY)
  if (raw === null) return 0
  const parsed = Number.parseInt(raw, BASE_TEN)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function isDismissedAnywhere() {
  return isStarPromptDismissed({
    session: dismissedThisSession,
    localStorage: readLocalStorageDismissed(),
    settings: usePreferencesStore.getState().settings.githubStarPromptDismissed,
  })
}

function clearThankedTimer() {
  if (thankedTimer !== null) {
    clearTimeout(thankedTimer)
    thankedTimer = null
  }
}

/** Copies a dismissal found in any store to local storage and persisted Settings. */
function syncDismissal() {
  if (!isDismissedAnywhere()) return
  dismissedThisSession = true
  if (!readLocalStorageDismissed()) {
    try {
      window.localStorage.setItem(GITHUB_STAR_PROMPT_DISMISSED_KEY, 'true')
    } catch {
      // Best effort: settings and in-memory dismissal still hold the choice.
    }
  }

  const preferences = usePreferencesStore.getState()
  if (
    preferences.isLoaded &&
    preferences.loadError === null &&
    !preferences.settings.githubStarPromptDismissed &&
    !settingsWriteInFlight
  ) {
    settingsWriteInFlight = true
    usePreferencesStore.setState((state) => ({
      settings: { ...state.settings, githubStarPromptDismissed: true },
    }))
    void api
      .updateSettings({ githubStarPromptDismissed: true })
      .catch((error: unknown) => {
        logger.warn('Could not save GitHub star prompt dismissal', {
          error: error instanceof Error ? error.message : String(error),
        })
      })
      .finally(() => {
        settingsWriteInFlight = false
      })
  }

  const phase = useUIStore.getState().githubStarPromptPhase
  if (phase === 'prompt' || phase === 'starring') {
    useUIStore.getState().setGitHubStarPromptPhase('hidden')
  }
}

/** Closes the prompt card and permanently records dismissal across stores. */
export function dismissGitHubStarPrompt() {
  clearThankedTimer()
  dismissedThisSession = true
  useUIStore.getState().setGitHubStarPromptPhase('hidden')
  syncDismissal()
}

/** Keeps a dismissal from Settings or another window in sync while the app runs. */
export function startGitHubStarPromptSync() {
  const unsubscribePreferences = usePreferencesStore.subscribe(() => {
    syncDismissal()
  })
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === GITHUB_STAR_PROMPT_DISMISSED_KEY) {
      syncDismissal()
    }
  }
  window.addEventListener('storage', onStorage)
  syncDismissal()
  return () => {
    unsubscribePreferences()
    window.removeEventListener('storage', onStorage)
  }
}

function waitForPreferencesLoaded() {
  const current = usePreferencesStore.getState()
  if (current.isLoaded) return Promise.resolve(current.loadError === null)
  return new Promise<boolean>((resolve) => {
    const unsubscribe = usePreferencesStore.subscribe((state) => {
      if (!state.isLoaded) return
      unsubscribe()
      resolve(state.loadError === null)
    })
  })
}

function waitForIdle() {
  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const restart = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        // Input inside another app or an embedded frame never reaches us; the next focus restarts.
        if (!document.hasFocus() || document.activeElement?.matches('iframe, webview')) return
        for (const type of ACTIVITY_EVENTS) window.removeEventListener(type, restart, true)
        resolve()
      }, GITHUB_STAR_PROMPT_IDLE_MS)
    }
    for (const type of ACTIVITY_EVENTS) {
      window.addEventListener(type, restart, { capture: true, passive: true })
    }
    restart()
  })
}

async function checkAlreadyStarred() {
  try {
    const result = await api.checkGithubStar()
    return result.starred
  } catch {
    return undefined
  }
}

/**
 * Stars OpenWaggle in place through `gh` when available, thanking the user on success;
 * otherwise opens the GitHub repository in the browser.
 */
export async function starOpenWaggleFromPrompt() {
  if (useUIStore.getState().githubStarPromptPhase !== 'prompt') return 'ignored' as const
  useUIStore.getState().setGitHubStarPromptPhase('starring')

  const starred = await api.starOpenWaggleRepo().then(
    (result) => result.starred,
    () => false,
  )

  // The user closed the card while the star call was in flight.
  if (useUIStore.getState().githubStarPromptPhase !== 'starring') return 'closed' as const

  if (starred) {
    // Switch to thanked before syncing dismissal so syncDismissal keeps the thank-you visible.
    useUIStore.getState().setGitHubStarPromptPhase('thanked')
    dismissedThisSession = true
    syncDismissal()
    clearThankedTimer()
    thankedTimer = setTimeout(() => {
      thankedTimer = null
      if (useUIStore.getState().githubStarPromptPhase === 'thanked') {
        useUIStore.getState().setGitHubStarPromptPhase('hidden')
      }
    }, GITHUB_STAR_PROMPT_THANKED_MS)
    return 'starred' as const
  }

  dismissGitHubStarPrompt()
  api.openExternal(GITHUB_STAR_PROMPT_URL).catch((error: unknown) => {
    logger.warn('Failed to open OpenWaggle GitHub repository', {
      error: error instanceof Error ? error.message : String(error),
    })
  })
  return 'opened-external' as const
}

/**
 * Counts a sent prompt. After more than five, asks once per session for a star when the user is
 * idle. Never asks once dismissed in localStorage or Settings, or if the user already starred.
 */
export async function recordPromptSent() {
  if (shownThisSession || promptCheckInFlight || isDismissedAnywhere()) return
  try {
    const sent = readSentCount() + 1
    window.localStorage.setItem(GITHUB_STAR_PROMPT_SENT_KEY, String(sent))
    if (!asksAfterPrompts(sent)) return
  } catch {
    // Storage that cannot be read or written cannot track prompt counts reliably, so never ask.
    return
  }

  if (isPopOutWindow()) return

  promptCheckInFlight = true
  try {
    const loaded = await waitForPreferencesLoaded()
    if (!loaded || isDismissedAnywhere()) return

    const starred = await checkAlreadyStarred()
    if (starred === undefined) return
    if (starred) {
      dismissGitHubStarPrompt()
      return
    }

    await waitForIdle()
    // Another window or settings sync can dismiss while the check or the idle wait runs.
    if (isDismissedAnywhere()) return

    shownThisSession = true
    useUIStore.getState().setGitHubStarPromptPhase('prompt')
  } finally {
    promptCheckInFlight = false
  }
}
