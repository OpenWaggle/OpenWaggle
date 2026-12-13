import { DOCKED_HEADER_ATTRIBUTE, PINNED_ROW_SELECTOR } from './docked-card-reveal'

/**
 * What a short chat's dock pins besides the folded queue's line: an opened card's rows and a folded
 * request.
 */
const DOCK_PINNED_SELECTOR = `${PINNED_ROW_SELECTOR}, [data-request-folded]`
/** The opened card keeps at least a touch row of its body between its pinned rows. */
const BODY_ROW_REM = 2.5

/** A folded card's shell that may pin its line at the dock's bottom, on the composer. */
export const DOCKED_BOTTOM_LINE_ATTRIBUTE = 'data-docked-bottom-line'
/** A row of an opened card's body, such as a queued message (`QueuedMessageRow`). */
export const DOCKED_ROW_ATTRIBUTE = 'data-docked-row'

/**
 * How much of a short chat's transcript a shown notice keeps while a card is open in the dock: its
 * 4.5rem, its title and one line, or its title (`globals.css`, `[data-dock-notice]`).
 */
export type NoticeRoom = 'full' | 'line' | 'title'

/** The transcript's height for a notice at each room, in pixels. */
interface NoticeRooms {
  readonly full: number
  readonly line: number
  readonly title: number
}

/** What the dock asks of the room the transcript and the dock share, in pixels. */
interface DockNeeds {
  /** The transcript's height and the dock's together, which the composer leaves them. */
  readonly space: number
  /**
   * What never gives way: the opened card's pinned rows, its heading with its question and its
   * decisions, or the opened queue's line, a folded request's line, and one row of the card's body.
   */
  readonly pinned: number
  /** The folded queue's line, which pins at the dock's bottom where there is room, or 0. */
  readonly line: number
}

/**
 * The notice's room in a short chat with a card open. What gives way, in this order: the opened
 * card's body beyond one row, which scrolls; the notice, down to its title and one line; the folded
 * queue's pin at the dock's bottom (`useRoomToPinLine`, which then finds no room, and the line
 * scrolls under the opened card); and last the notice's one line. The opened card's heading and
 * decisions and a folded request's line never give way.
 */
export function noticeRoom(needs: DockNeeds, rooms: NoticeRooms) {
  if (needs.space - rooms.full >= needs.pinned + needs.line) return 'full'
  if (needs.space - rooms.line >= needs.pinned) return 'line'
  return 'title'
}

/** The rows `dock` pins that are not in `except`, a folded card's shell pinned on its own. */
export function pinnedRowsHeight(dock: HTMLElement, except: HTMLElement | null) {
  let height = 0
  for (const row of dock.querySelectorAll<HTMLElement>(DOCK_PINNED_SELECTOR)) {
    if (!except?.contains(row)) height += row.offsetHeight
  }
  return height
}

/** One row of the opened card's body: a touch row, or the opened queue's first message if taller. */
export function bodyRowHeight(dock: HTMLElement) {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  const queueOpened = dock.querySelector('[data-docked-card="line"]') !== null
  const first = queueOpened ? dock.querySelector<HTMLElement>(`[${DOCKED_ROW_ATTRIBUTE}]`) : null
  return Math.max(BODY_ROW_REM * rem, first?.offsetHeight ?? 0)
}

/** A registered length the stylesheet computes, in pixels, or null where it is not there. */
function lengthOf(style: CSSStyleDeclaration, property: string) {
  const value = Number.parseFloat(style.getPropertyValue(property))
  return Number.isFinite(value) ? value : null
}

/** The transcript's heights for a notice, as `globals.css` computes them on `transcript`. */
function noticeRooms(transcript: HTMLElement) {
  const style = getComputedStyle(transcript)
  const full = lengthOf(style, '--notice-room-full')
  const line = lengthOf(style, '--notice-room-line')
  const title = lengthOf(style, '--notice-room-title')
  return full === null || line === null || title === null ? null : { full, line, title }
}

/** The chat's transcript beside `dock`, which a notice shows in. */
export function transcriptBeside(dock: HTMLElement) {
  return (
    dock
      .closest('[data-chat-panel-main]')
      ?.querySelector<HTMLElement>('[data-chat-transcript-area]') ?? null
  )
}

/** The transcript's height and the dock's together, which a notice coming or going does not change. */
function spaceOf(dock: HTMLElement, transcript: HTMLElement) {
  return transcript.getBoundingClientRect().height + dock.getBoundingClientRect().height
}

/**
 * The notice's room for `dock` and `transcript` as they are laid out now. A notice keeps its
 * 4.5rem unless one shows while a card is open in the dock.
 */
export function measureNoticeRoom(dock: HTMLElement, transcript: HTMLElement) {
  const notice = transcript.querySelector('[data-notification-stack] [data-notification-level]')
  const opened = dock.querySelector('[data-docked-actions="pinned"], [data-docked-card="line"]')
  const rooms = notice && opened ? noticeRooms(transcript) : null
  if (!rooms) return 'full'
  const shell = dock.querySelector<HTMLElement>(`[${DOCKED_BOTTOM_LINE_ATTRIBUTE}]`)
  return noticeRoom(
    {
      space: spaceOf(dock, transcript),
      pinned: pinnedRowsHeight(dock, shell) + bodyRowHeight(dock),
      line: shell?.offsetHeight ?? 0,
    },
    rooms,
  )
}

/**
 * Whether `line`, the folded queue's shell, pins at the dock's bottom under an opened card: where
 * the dock leaves it, the card's pinned rows and a row of the card's body, with a notice at its
 * title and one line. The answer is the same whether a notice shows or not, as `space` is: the
 * card's decisions pin above the line, and moved by its height as a notice came or went where the
 * pin did. A notice keeping its 4.5rem leaves the line pinned (`noticeRoom`), and one down to its
 * title leaves it scrolling. A chat that is narrow but not short keeps the transcript's 4.5rem with
 * or without a notice. With no transcript to measure, the dock's own height decides.
 */
export function roomToPinLine(
  dock: HTMLElement,
  transcript: HTMLElement | null,
  line: HTMLElement,
) {
  const needs = pinnedRowsHeight(dock, line) + bodyRowHeight(dock) + line.offsetHeight
  const rooms = transcript ? noticeRooms(transcript) : null
  if (!transcript || !rooms) return dock.clientHeight >= needs
  const kept = dock.closest('[data-chat-short]') ? rooms.line : rooms.full
  return spaceOf(dock, transcript) - kept >= needs
}

/** The lines a pinned question shows at most, then an ellipsis; its title has all of it. */
export const PINNED_QUESTION_LINES = 3
/** What an opened request's body must keep whole beside its pinned question: its Details. */
export const REQUEST_DETAILS_ATTRIBUTE = 'data-request-details'

/**
 * Whether an opened request in a short chat pins its question with its heading: only where its body
 * then keeps Details whole between its pinned rows. Pinned at 125% with touch in the smallest
 * pop-out, it left Details 14px of its 30px, which it had whole with the question in the body. The
 * answer is the same whether a notice shows or not, so the question never moves as one comes or
 * goes: `space` is the transcript's and the dock's together, which the dock has with no notice. The
 * question counts at its pinned height, three lines at most.
 */
export function roomToPinQuestion(
  dock: HTMLElement,
  transcript: HTMLElement,
  question: HTMLElement,
) {
  const card = question.closest<HTMLElement>('[data-request-ribbon]')
  const header = card?.querySelector<HTMLElement>(`[${DOCKED_HEADER_ATTRIBUTE}]`)
  if (!card || !header) return true
  const lineHeight = Number.parseFloat(getComputedStyle(question).lineHeight)
  const most = Number.isFinite(lineHeight) ? PINNED_QUESTION_LINES * lineHeight : Infinity
  const pinnedNow = header.contains(question) ? question.offsetHeight : 0
  const shell = dock.querySelector<HTMLElement>(`[${DOCKED_BOTTOM_LINE_ATTRIBUTE}]`)
  const pinned = pinnedRowsHeight(dock, shell) - pinnedNow + Math.min(question.offsetHeight, most)
  const details = card.querySelector<HTMLElement>(`[${REQUEST_DETAILS_ATTRIBUTE}]`)
  return spaceOf(dock, transcript) - pinned >= (details?.offsetHeight ?? 0)
}
