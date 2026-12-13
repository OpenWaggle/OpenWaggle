import type { ComposerGet, ComposerSet } from './composer-store-types'

const PROMPT_HISTORY_KEY = 'openwaggle:prompt-history'
export const PROMPT_HISTORY_MAX = 100

function isPromptHistoryEntry(entry: unknown): entry is string {
  return typeof entry === 'string' && entry.trim().length > 0
}

export function loadPromptHistory() {
  return storedPromptHistory() ?? []
}

/** What storage holds, or `null` when it holds nothing readable. */
function storedPromptHistory() {
  try {
    const stored = getStorage()?.getItem(PROMPT_HISTORY_KEY)
    if (!stored) return null
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return null
    return parsed.filter(isPromptHistoryEntry).slice(-PROMPT_HISTORY_MAX)
  } catch {
    return null
  }
}

export function createHistoryActions(set: ComposerSet, get: ComposerGet) {
  return {
    pushHistory(text: string) {
      const trimmed = text.trim()
      if (!trimmed) return
      set((state) => pushPromptHistory(state.promptHistory, trimmed))
    },

    historyUp(currentInput: string) {
      const { promptHistory, historyIndex } = startOfHistory(get())
      if (promptHistory.length === 0 || historyIndex <= 0) return null
      const newIndex = historyIndex - 1
      set((state) => ({
        promptHistory,
        historyIndex: newIndex,
        draftInput: historyIndex === promptHistory.length ? currentInput : state.draftInput,
      }))
      return promptHistory[newIndex] ?? null
    },

    historyDown() {
      const { promptHistory, historyIndex } = get()
      if (historyIndex >= promptHistory.length) return null
      const newIndex = historyIndex + 1
      set({ historyIndex: newIndex })
      return newIndex === promptHistory.length
        ? get().draftInput
        : (promptHistory[newIndex] ?? null)
    },
  }
}

/**
 * Where Up starts: a first Up reads the history storage holds now, so a prompt the other window
 * sent (the main window, or a Session pop-out) is there before this one sends.
 */
function startOfHistory(state: { promptHistory: readonly string[]; historyIndex: number }) {
  if (state.historyIndex < state.promptHistory.length) return state
  const stored = storedPromptHistory()
  return stored === null ? state : { promptHistory: stored, historyIndex: stored.length }
}

function getStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

function savePromptHistory(entries: readonly string[]) {
  try {
    getStorage()?.setItem(PROMPT_HISTORY_KEY, JSON.stringify(entries))
  } catch {
    // Ignore localStorage quota errors or missing storage.
  }
}

/**
 * Adds a sent prompt to the history storage holds now, not to this window's copy: the main window
 * and a Session pop-out both send, and each keeps the other's prompts.
 */
function pushPromptHistory(promptHistory: readonly string[], trimmed: string) {
  const current = storedPromptHistory() ?? promptHistory
  const last = current[current.length - 1]
  if (last === trimmed) {
    return { promptHistory: current, historyIndex: current.length, draftInput: '' }
  }
  const entries = [...current, trimmed].slice(-PROMPT_HISTORY_MAX)
  savePromptHistory(entries)
  return { promptHistory: entries, historyIndex: entries.length, draftInput: '' }
}
