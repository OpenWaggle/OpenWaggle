import {
  type RefObject,
  useContext,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { revealInDock } from '../lib/docked-card-reveal'
import { type DockedCardRank, DockedCardsContext } from './docked-cards'
import { useChatSurfaceSize } from './useChatSurfaceSize'

const subscribeNowhere = () => () => {}
const noneShown = () => null

/**
 * This card's place among the cards docked above one composer (`docked-cards.ts`): whether it is
 * the one shown open, and folding the others when the user opens it. A card outside a dock is
 * always shown.
 */
function useDockedCardEntry(rank: DockedCardRank, wantsOpen: boolean, fold: () => void) {
  const cards = useContext(DockedCardsContext)
  const id = useId()
  const shownOpen = useSyncExternalStore(
    cards?.subscribe ?? subscribeNowhere,
    cards?.shownOpen ?? noneShown,
  )
  const onFold = useEffectEvent(fold)
  useLayoutEffect(() => {
    cards?.update(id, { rank, wantsOpen, fold: () => onFold() })
  }, [cards, id, rank, wantsOpen])
  useLayoutEffect(() => () => cards?.remove(id), [cards, id])
  return {
    shown: shownOpen === null || shownOpen === id,
    foldOthers: () => cards?.foldAllBut(id),
    folded: () => cards?.fold(id),
  }
}

/**
 * How a docked card chose to show (`docs/specs/session-pop-out.md`, "The chat surface at small
 * sizes"): `auto` follows the chat's size, folded in a short chat, until the user acts on the
 * card, but a card that arrives opened (a request or a question) is open at any size. `yielded` is
 * a card folded as another opened in a short chat: it follows the chat's size, folded in a short
 * chat. `kept` is a card the user worked in, open at any size from then on. `open` and `folded` are
 * the user's use of the fold toggle, which then stays on the opened card at any size.
 */
type FoldChoice = 'auto' | 'yielded' | 'kept' | 'open' | 'folded'

/** A field the user types or chooses in: opening a card puts the caret there first. */
const FIELD_SELECTOR = 'textarea:not([disabled]), input:not([disabled]), select:not([disabled])'
/** The card's title, focusable from script only (`tabIndex={-1}`). */
export const DOCKED_CARD_TITLE_ATTRIBUTE = 'data-docked-card-title'
/** Both of a card's fold toggles, the folded line's and the opened card's, carry it. */
export const DOCKED_FOLD_TOGGLE_ATTRIBUTE = 'data-docked-fold-toggle'

/**
 * Focus for a card the user just opened: its first field, or else its title, so no decision has
 * focus and a held Enter grants nothing. The title is focused without scrolling, then shown above
 * the decisions pinned at the dock's bottom, from the card's top where both fit. Where the
 * decisions leave it no room, focus stays on the fold toggle, which is in view. The pinned row
 * keeps the toggle under the pointer where it was.
 */
function focusOpenedCard(card: HTMLElement | null) {
  if (!card) return
  const field = card.querySelector<HTMLElement>(FIELD_SELECTOR)
  if (field) {
    field.focus()
    return
  }
  const toggle = card.querySelector<HTMLElement>(`[${DOCKED_FOLD_TOGGLE_ATTRIBUTE}]`)
  const title = card.querySelector<HTMLElement>(`[${DOCKED_CARD_TITLE_ATTRIBUTE}]`)
  // A card with no title (the queue) keeps focus on its toggle, which stayed where it was.
  if (title && revealInDock(card, title, card)) title.focus({ preventScroll: true })
  else toggle?.focus()
}

export interface DockedCardFold {
  /** The card shows as its one line. */
  readonly folded: boolean
  /**
   * The opened card shows its fold toggle: in a short chat, where folding is how cards start, and
   * once the user has used the toggle, so the place they clicked keeps it.
   */
  readonly foldable: boolean
  readonly open: () => void
  /** Folds the card. `focus: false` leaves focus where it is, for a fold not asked for. */
  readonly fold: (options?: { readonly focus?: boolean }) => void
  /**
   * Folds the card for something else's room, not by the user's choice: it then follows the
   * chat's size, folded in a short chat, as when another card opens. Focus stays where it is.
   */
  readonly yieldRoom: () => void
  /** For the card's `onFocus`: focus entering an untouched card keeps it open at any size. */
  readonly keepOpen: () => void
}

/**
 * Whether a card docked above the composer shows folded to one line. An untouched card is folded
 * in a short chat, unless it `arrivesOpen`: a request or a question arrives opened at any size, so
 * its heading, question and decisions show without a click. Once the user opens it, folds it or
 * moves focus into it, it keeps that state, so a resize cannot fold away an answer being typed. The
 * choice starts over when `resetKey` changes, such as the Session a queue belongs to; each request
 * is a card of its own, so the next one arrives opened after the user hid this one.
 *
 * `cardRef` is on the root of both the line and the opened card. Opening moves focus to the card's
 * first field or its title (`focusOpenedCard`); folding moves it to the line's toggle, so a
 * keyboard user is never left on the page's body.
 *
 * In a short chat one docked card is open at a time (`docked-cards.ts`): opening this one folds the
 * others, and where another of a higher `rank` is open this one shows as its line, so a request
 * arriving opened folds an opened queue there.
 */
export function useDockedCardFold(
  cardRef: RefObject<HTMLElement | null>,
  resetKey: string | null = null,
  rank: DockedCardRank = 'request',
  arrivesOpen = false,
) {
  const { short } = useChatSurfaceSize()
  const [state, setState] = useState<{ readonly key: string | null; readonly choice: FoldChoice }>({
    key: resetKey,
    choice: 'auto',
  })
  const choice = state.key === resetKey ? state.choice : 'auto'
  const followsSize = choice === 'yielded' || (choice === 'auto' && !arrivesOpen)
  const foldedByChoice = choice === 'folded' || (followsSize && short)
  const wantsOpen = short && !foldedByChoice
  // Folded by another's opening, it follows the chat's size again, not the user's Hide.
  const docked = useDockedCardEntry(rank, wantsOpen, () =>
    setState({ key: resetKey, choice: 'yielded' }),
  )
  const folded = foldedByChoice || (wantsOpen && !docked.shown)
  const focusAfter = useRef<'open' | 'fold' | null>(null)
  useLayoutEffect(() => {
    const pending = focusAfter.current
    if (pending === null || (pending === 'open') === folded) return
    focusAfter.current = null
    if (pending === 'open') {
      focusOpenedCard(cardRef.current)
      return
    }
    cardRef.current?.querySelector<HTMLElement>(`[${DOCKED_FOLD_TOGGLE_ATTRIBUTE}]`)?.focus()
  }, [cardRef, folded])
  const fold: DockedCardFold = {
    folded,
    foldable: short || choice === 'open' || choice === 'folded',
    open: () => {
      focusAfter.current = 'open'
      setState({ key: resetKey, choice: 'open' })
      if (short) docked.foldOthers()
    },
    fold: (options) => {
      focusAfter.current = options?.focus === false ? null : 'fold'
      setState({ key: resetKey, choice: 'folded' })
      docked.folded()
    },
    yieldRoom: () => {
      setState({ key: resetKey, choice: 'yielded' })
      docked.folded()
    },
    keepOpen: () => {
      if ((choice === 'auto' || choice === 'yielded') && !folded) {
        setState({ key: resetKey, choice: 'kept' })
      }
    },
  }
  return fold
}
