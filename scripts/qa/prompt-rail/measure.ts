import type { CDPSession } from '@playwright/test'
import { markerPoint, openQaSession, parkPointer, type QaContext } from './page'

/**
 * What the rail costs while a 1,500-prompt transcript scrolls and while the pointer crosses the
 * rail: the self time of the rail's own code in a sampling CPU profile, beside all script time.
 */

const SAMPLING_INTERVAL_US = 100
const MICROSECONDS_PER_MS = 1000
const MS_DECIMALS = 100
const SCROLL_FRAMES = 300
const SCROLL_STEP_PX = 40
/** A page that paints once a second would need five minutes for 300 frames. */
const SCROLL_BUDGET_MS = 20_000
const POINTER_MOVES = 300
const POINTER_MARKERS = 50
const FIRST_POINTER_MARKER = 5
const MARKER_HEIGHT_PX = 10
const MEDIAN = 0.5
const P95 = 0.95
/** The rail's lazy chunk in a build, or its source files under the dev server. */
const RAIL_CODE = /TranscriptPromptRail|prompt-rail/
const NOT_SCRIPT = new Set(['(idle)', '(program)', '(garbage collector)'])

function roundMs(microseconds: number) {
  return Math.round((microseconds / MICROSECONDS_PER_MS) * MS_DECIMALS) / MS_DECIMALS
}

async function profile(cdp: CDPSession, run: () => Promise<void>) {
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: SAMPLING_INTERVAL_US })
  await cdp.send('Profiler.start')
  await run()
  const stopped = await cdp.send('Profiler.stop')
  const nodes = new Map(stopped.profile.nodes.map((node) => [node.id, node.callFrame]))
  const deltas = stopped.profile.timeDeltas ?? []
  let script = 0
  let rail = 0
  for (const [index, id] of (stopped.profile.samples ?? []).entries()) {
    const frame = nodes.get(id)
    const self = deltas[index] ?? 0
    if (!frame || NOT_SCRIPT.has(frame.functionName)) continue
    script += self
    if (RAIL_CODE.test(frame.url)) rail += self
  }
  return { scriptMs: roundMs(script), railMs: roundMs(rail) }
}

async function measureScroll(context: QaContext) {
  const frames = Math.max(
    1,
    Math.min(SCROLL_FRAMES, Math.floor(SCROLL_BUDGET_MS / Math.max(1, context.frameMs))),
  )
  let intervals: readonly number[] = []
  const cost = await profile(context.cdp, async () => {
    intervals = await context.page.evaluate(
      async ({ count, step }) => {
        const scroller = document.querySelector('[role="log"][aria-label="Chat messages"]')
        const times: number[] = []
        let last = performance.now()
        for (let frame = 0; frame < count; frame += 1) {
          if (scroller) scroller.scrollTop -= step
          await new Promise((resolve) => requestAnimationFrame(resolve))
          const now = performance.now()
          times.push(now - last)
          last = now
        }
        return times.sort((first, second) => first - second)
      },
      { count: frames, step: SCROLL_STEP_PX },
    )
  })
  const at = (share: number) =>
    roundMs((intervals[Math.floor(intervals.length * share)] ?? 0) * MICROSECONDS_PER_MS)
  return { frames, frameP50Ms: at(MEDIAN), frameP95Ms: at(P95), ...cost }
}

async function measurePointer(context: QaContext) {
  const { page } = context
  const start = await markerPoint(page, FIRST_POINTER_MARKER)
  const cost = await profile(context.cdp, async () => {
    for (let move = 0; move < POINTER_MOVES; move += 1) {
      await page.mouse.move(start.x, start.y + (move % POINTER_MARKERS) * MARKER_HEIGHT_PX)
    }
  })
  await parkPointer(page)
  return {
    moves: POINTER_MOVES,
    ...cost,
    railMsPerMove: Math.round((cost.railMs / POINTER_MOVES) * MS_DECIMALS) / MS_DECIMALS,
  }
}

export async function measureRail(context: QaContext) {
  await openQaSession(context, 'huge')
  const scroll = await measureScroll(context)
  const pointer = await measurePointer(context)
  return { scroll, pointer }
}

export type RailMeasurements = Awaited<ReturnType<typeof measureRail>>
