import { createContext } from 'react'

/**
 * Which docked card shows open when several want to: a request, a question or a branch summary,
 * all of which hold the user, before the queue.
 */
export type DockedCardRank = 'queue' | 'request'

const RANK_ORDER: Readonly<Record<DockedCardRank, number>> = { queue: 0, request: 1 }

interface DockedCardEntry {
  readonly rank: number
  /** Mount order: of two of a rank the later one shows, docked nearer the composer. */
  readonly order: number
  /** Open by its own choice: opened, or worked in, while the chat was roomy. */
  readonly wantsOpen: boolean
  /**
   * Folds the card to its line, leaving focus where it is. It then follows the chat's size, open
   * again in a roomy chat, as the user did not hide it.
   */
  readonly fold: () => void
}

/**
 * The cards docked above one composer (`ChatComposerDock`). In a short chat one of them is open at
 * a time: opening one folds the others to their lines, and of several that are open by their own
 * choice, such as cards opened while the chat was roomy, the highest rank shows. Every docked card
 * can then show whole and still leave the composer its room. A card outside a dock, as in a test of
 * the card alone, has no others to fold.
 *
 * The user's opening or folding of a card reaches the dock in their click (`foldAllBut`, `fold`),
 * not after the card's commit, so the card shown next opens in that same commit. A commit between
 * them left the dock with every card folded for one layout read, which grew the transcript for that
 * moment.
 */
export function createDockedCards() {
  const entries = new Map<string, DockedCardEntry>()
  const listeners = new Set<() => void>()
  let mounted = 0
  let shown: string | null = null

  const emitIfShownChanged = () => {
    let best: (DockedCardEntry & { readonly id: string }) | null = null
    for (const [id, entry] of entries) {
      if (!entry.wantsOpen) continue
      const outranks =
        best === null ||
        entry.rank > best.rank ||
        (entry.rank === best.rank && entry.order > best.order)
      if (outranks) best = { id, ...entry }
    }
    const next = best?.id ?? null
    if (next === shown) return
    shown = next
    for (const listener of listeners) listener()
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** The card shown open of those that want to be, in a short chat. */
    shownOpen: () => shown,
    update(id: string, card: { rank: DockedCardRank; wantsOpen: boolean; fold: () => void }) {
      const order = entries.get(id)?.order ?? (mounted += 1)
      entries.set(id, {
        rank: RANK_ORDER[card.rank],
        order,
        wantsOpen: card.wantsOpen,
        fold: card.fold,
      })
      emitIfShownChanged()
    },
    remove(id: string) {
      if (entries.delete(id)) emitIfShownChanged()
    },
    /** The user opened `id`: every other card folds to its line. */
    foldAllBut(id: string) {
      for (const [other, entry] of entries) {
        if (other !== id && entry.wantsOpen) {
          entries.set(other, { ...entry, wantsOpen: false })
          entry.fold()
        }
      }
      emitIfShownChanged()
    },
    /** The user folded `id`: the card shown open after it, if any, shows in the same commit. */
    fold(id: string) {
      const entry = entries.get(id)
      if (!entry?.wantsOpen) return
      entries.set(id, { ...entry, wantsOpen: false })
      emitIfShownChanged()
    },
  }
}

export type DockedCards = ReturnType<typeof createDockedCards>

/** The dock's cards, for each card's `useDockedCardFold`. */
export const DockedCardsContext = createContext<DockedCards | null>(null)
