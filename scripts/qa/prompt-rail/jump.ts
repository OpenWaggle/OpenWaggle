import type { Page } from '@playwright/test'
import { markerPoint, type QaContext, type RailState, railState, waitForState } from './page'
import { promptText } from './seed'

/** Where a prompt lands: the line a sent message is held on, below the transcript's top. */
export const LANDING_TOP_PX = 24
const LANDING_TOLERANCE_PX = 1
const FLASH_WAIT_MS = 2500
/** The end of a prompt's text names it: "(prompt 7)". */
const TEXT_TAIL = -12

declare global {
  interface Window {
    /** Every scroll position the transcript passed through since the QA started watching. */
    railQaPositions?: number[]
    /** The vertical wheel distance the page received since the QA started watching. */
    railQaWheel?: number
  }
}

export function landedAt(state: RailState, promptNumber: number) {
  return state.bubbles.some(
    (bubble) =>
      bubble.text.includes(promptText(promptNumber)) &&
      Math.abs(bubble.top - LANDING_TOP_PX) <= LANDING_TOLERANCE_PX,
  )
}

/** Starts recording the transcript's scroll positions, to tell a glide from a jump. */
export function watchScroll(page: Page) {
  return page.evaluate(() => {
    const scroller = document.querySelector('[role="log"][aria-label="Chat messages"]')
    const positions: number[] = []
    window.railQaPositions = positions
    scroller?.addEventListener('scroll', () => positions.push(Math.round(scroller.scrollTop)), {
      passive: true,
    })
  })
}

function scrollPositions(page: Page) {
  return page.evaluate(() => new Set(window.railQaPositions ?? []).size)
}

export interface Jump {
  readonly landed: boolean
  readonly elapsedMs: number
  /** Distinct scroll positions on the way: one or two for a jump, many for a glide. */
  readonly positions: number
  readonly flashed: boolean
  readonly state: RailState
}

/** Waits for prompt `promptNumber` to land, noting whether its bubble lit up on the way. */
export async function awaitLanding(page: Page, promptNumber: number, timeoutMs?: number) {
  const seen = { flash: false, positions: new Set<number>() }
  const lit = (state: RailState) =>
    state.bubbles.some(
      (bubble) => bubble.animated && bubble.text.includes(promptText(promptNumber)),
    )
  const result = await waitForState(
    page,
    async () => {
      const state = await railState(page)
      seen.positions.add(state.scrollTop)
      seen.flash ||= lit(state)
      return state
    },
    (state) => landedAt(state, promptNumber),
    timeoutMs,
  )
  // A prompt that had to be mounted first lights up a frame or two after it landed.
  if (result.accepted && !seen.flash) {
    seen.flash = (await waitForState(page, () => railState(page), lit, FLASH_WAIT_MS)).accepted
  }
  const jump: Jump = {
    landed: result.accepted,
    elapsedMs: result.elapsedMs,
    // A busy page can coalesce a glide's scroll events into one, so the polls count as well.
    positions: Math.max(await scrollPositions(page), seen.positions.size),
    flashed: seen.flash,
    state: result.value,
  }
  return jump
}

/** Presses marker `index` with the pointer and waits for its prompt to land. */
export async function pressMarker(context: QaContext, index: number) {
  const { page } = context
  const point = await markerPoint(page, index)
  await page.mouse.move(point.x, point.y)
  await watchScroll(page)
  await page.mouse.down()
  await page.mouse.up()
  return awaitLanding(page, index + 1)
}

export function describeJump(jump: Jump) {
  const summary = `landed ${String(jump.landed)} in ${String(jump.elapsedMs)} ms, ${String(jump.positions)} scroll positions, flashed ${String(jump.flashed)}`
  if (jump.landed) return summary
  const seen = jump.state.bubbles.map(
    (bubble) => `${String(bubble.top)}px ${bubble.text.slice(TEXT_TAIL)}`,
  )
  return `${summary}; on screen: ${seen.join(', ') || 'no prompt'}`
}
