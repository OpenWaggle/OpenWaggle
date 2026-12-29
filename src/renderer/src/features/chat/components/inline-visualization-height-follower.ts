/**
 * Follows the height a visualization frame reports, and holds it when the page chases its own
 * height: a page sized from the viewport (`height: 100vh`, `min-height: 100%`) grows every time
 * the frame grows, and one that toggles a scrollbar or a wrapped line flips between two heights.
 * Following either to the end would grow the frame to its cap or flicker it forever, so the
 * follower stops applying reports while the page keeps changing, then applies the latest height
 * once the page has been quiet. The idea is t3code's `htmlRenderHeightFollower` (MIT).
 */

/** Growth reports in a row, each close to the last, before the page counts as chasing. */
const MAX_CHASING_GROWTHS = 8
/** A growth this soon after the last one answers it: the page is reacting to its own frame. */
const CHASING_GAP_MS = 400
/** Direction changes inside the window before the page counts as flipping. */
const MAX_DIRECTION_FLIPS = 4
const FLIP_WINDOW_MS = 1000
/** A held page is released, and its latest height applied, after this long without a report. */
const QUIET_MS = 1000

export interface HeightFollowerClock {
  readonly now: () => number
  readonly setTimer: (callback: () => void, delayMs: number) => unknown
  readonly clearTimer: (timer: unknown) => void
}

const browserClock: HeightFollowerClock = {
  now: () => performance.now(),
  setTimer: (callback, delayMs) => window.setTimeout(callback, delayMs),
  clearTimer: (timer) => {
    if (typeof timer === 'number') window.clearTimeout(timer)
  },
}

export function createHeightFollower(
  initialHeight: number,
  apply: (height: number) => void,
  clock: HeightFollowerClock = browserClock,
) {
  let shown = initialHeight
  let direction = 0
  let flips: number[] = []
  let growths = 0
  let lastGrowthAt = Number.NEGATIVE_INFINITY
  let held = false
  let pending = initialHeight
  let quietTimer: unknown = null

  const clearQuietTimer = () => {
    if (quietTimer === null) return
    clock.clearTimer(quietTimer)
    quietTimer = null
  }
  const forget = () => {
    direction = 0
    flips = []
    growths = 0
    lastGrowthAt = Number.NEGATIVE_INFINITY
  }
  const release = () => {
    quietTimer = null
    held = false
    forget()
    if (pending === shown) return
    shown = pending
    apply(shown)
  }
  const hold = (height: number) => {
    held = true
    pending = height
    clearQuietTimer()
    quietTimer = clock.setTimer(release, QUIET_MS)
  }

  const report = (height: number) => {
    if (held) {
      hold(height)
      return
    }
    const next = Math.sign(height - shown)
    if (next === 0) return
    const now = clock.now()
    if (next === -direction) {
      flips = [...flips.filter((at) => now - at < FLIP_WINDOW_MS), now]
    }
    direction = next
    if (next > 0) {
      growths = now - lastGrowthAt <= CHASING_GAP_MS ? growths + 1 : 1
      lastGrowthAt = now
    } else {
      growths = 0
    }
    if (flips.length >= MAX_DIRECTION_FLIPS || growths >= MAX_CHASING_GROWTHS) {
      hold(height)
      return
    }
    shown = height
    apply(height)
  }

  return {
    report,
    /** Starts over at `height`, for a frame that reloads. */
    reset(height: number) {
      clearQuietTimer()
      held = false
      shown = height
      pending = height
      forget()
    },
    dispose: clearQuietTimer,
  }
}
