import { markerContrast } from './contrast'
import { awaitLanding, describeJump, pressMarker } from './jump'
import {
  markerPoint,
  NARROW_WINDOW,
  openQaSession,
  parkPointer,
  type QaContext,
  railState,
  screenshot,
  setViewport,
  waitForState,
  WIDE_WINDOW,
} from './page'
import { promptText, QA_SESSIONS } from './seed'

export interface CheckResult {
  readonly name: string
  readonly pass: boolean
  readonly detail: string
}

const NON_TEXT_CONTRAST_FLOOR = 3
const RATIO_DECIMALS = 2
const SHORT_SESSION_WAIT_MS = 1500
/** A glide passes through many positions; a jump through one or two. */
const GLIDE_MIN_POSITIONS = 4
const JUMP_MAX_POSITIONS = 2
/** Slower than this and a 300 ms glide has too few frames to tell from a jump. */
const SLOW_FRAME_MS = 50
const HUGE_MOUNTED_ROWS_MAX = 300
const WHEEL_DISTANCE_PX = -300
const WHEEL_TOLERANCE_PX = 2
const MOVE_STEPS = 6
/** The prompt whose preview and jump the checks try: early, and not loaded in a long Session. */
const EARLY_PROMPT = 3
/** A prompt of the 60-prompt Session outside the rows mounted at its end. */
const FAR_PROMPT = 5
const ARROW_STEPS = 2

function ratio(value: number) {
  return `${value.toFixed(RATIO_DECIMALS)}:1`
}

async function hoverMarker(context: QaContext, index: number) {
  const point = await markerPoint(context.page, index)
  await context.page.mouse.move(point.x, point.y)
  return point
}

function previewOf(context: QaContext, promptNumber: number) {
  const expected = [promptText(promptNumber), `Done with prompt ${String(promptNumber)}`]
  return waitForState(
    context.page,
    () => railState(context.page),
    (state) => expected.every((text) => state.preview?.includes(text) ?? false),
  )
}

export async function checkShortSession(context: QaContext) {
  await openQaSession(context, 'three')
  await context.page.waitForTimeout(SHORT_SESSION_WAIT_MS)
  const state = await railState(context.page)
  return {
    name: '3 prompts: no rail',
    pass: state.markers === 0 && state.bubbles.length > 0,
    detail: `${String(state.markers)} markers`,
  }
}

export async function checkMarkers(context: QaContext) {
  await openQaSession(context, 'eight')
  const { prompts } = QA_SESSIONS.eight
  const { value } = await waitForState(
    context.page,
    () => railState(context.page),
    (state) => state.markers === prompts && state.lit.length > 0,
  )
  await screenshot(context, '01-at-rest')
  return {
    name: '8 prompts: one marker each, turns in view lit',
    pass: value.markers === prompts && value.lit.includes(prompts - 1),
    detail: `${String(value.markers)} markers, lit ${value.lit.join(',')}`,
  }
}

export async function checkContrast(context: QaContext) {
  const state = await railState(context.page)
  const inViewIndex = state.lit.at(-1) ?? -1
  const atRest = await markerContrast(context.page, 0)
  const inView = await markerContrast(context.page, inViewIndex)
  await hoverMarker(context, 1)
  await waitForState(
    context.page,
    () => railState(context.page),
    (next) => next.active === 1,
  )
  const active = await markerContrast(context.page, 1)
  await parkPointer(context.page)
  const ratios = [atRest.ratio, inView.ratio, active.ratio]
  return {
    name: 'Markers are 3:1 or more against the transcript at rest, in view and pointed at',
    pass:
      !state.lit.includes(0) &&
      ratios.every((value) => value >= NON_TEXT_CONTRAST_FLOOR) &&
      atRest.ratio < inView.ratio &&
      inView.ratio < active.ratio,
    detail: `at rest ${ratio(atRest.ratio)}, in view ${ratio(inView.ratio)}, pointed at ${ratio(active.ratio)} on ${atRest.surface}`,
  }
}

export async function checkPreview(context: QaContext) {
  const previewed = EARLY_PROMPT
  await hoverMarker(context, previewed - 1)
  const { accepted, value } = await previewOf(context, previewed)
  await screenshot(context, '02-hover-preview')
  await parkPointer(context.page)
  return {
    name: 'Pointing at a marker previews the prompt and the end of its answer',
    pass: accepted,
    detail: (value.preview ?? 'no preview').slice(0, promptText(previewed).length),
  }
}

export async function checkNearJump(context: QaContext) {
  // From prompt 3 to prompt 4: one turn away, with enough conversation below it to land.
  const from = EARLY_PROMPT
  await pressMarker(context, from - 1)
  const jump = await pressMarker(context, from)
  await parkPointer(context.page)
  const cannotGlide =
    context.reducedMotion || !context.smoothScroll || context.frameMs > SLOW_FRAME_MS
  return {
    name: 'A press on a prompt within one screen glides to it and lands at 24px',
    pass: jump.landed && (cannotGlide || jump.positions >= GLIDE_MIN_POSITIONS),
    detail: `${describeJump(jump)}${context.smoothScroll ? '' : '; Chromium applies a smooth scroll at once on this system'}`,
  }
}

export async function checkFarJump(context: QaContext) {
  await openQaSession(context, 'sixty')
  const jump = await pressMarker(context, FAR_PROMPT - 1)
  await screenshot(context, '03-far-jump')
  await parkPointer(context.page)
  return {
    name: 'A press on a prompt outside the mounted rows lands at 24px and lights its bubble',
    pass: jump.landed && jump.flashed,
    detail: describeJump(jump),
  }
}

export async function checkScrub(context: QaContext) {
  const { page } = context
  const stops = [40, 30, 20] as const
  const start = await hoverMarker(context, stops[0])
  await page.mouse.down()
  const scrubbing = (await railState(page)).scrubbing
  const landings: boolean[] = []
  for (const stop of stops.slice(1)) {
    const point = await markerPoint(page, stop)
    await page.mouse.move(start.x, point.y, { steps: MOVE_STEPS })
    landings.push((await awaitLanding(page, stop + 1)).landed)
  }
  await page.mouse.up()
  const after = await railState(page)
  await parkPointer(page)
  return {
    name: 'Dragging along the rail shows each prompt crossed at once',
    pass: scrubbing && landings.every(Boolean) && !after.scrubbing,
    detail: `scrubbing ${String(scrubbing)}, landed ${landings.join(',')}, still scrubbing after ${String(after.scrubbing)}`,
  }
}

export async function checkKeyboard(context: QaContext) {
  const { page } = context
  const start = await page.evaluate(() => {
    const stop = document.querySelector('.prompt-rail-item[tabindex="0"]')
    if (stop instanceof HTMLElement) stop.focus()
    return stop?.parentElement ? [...stop.parentElement.children].indexOf(stop) : -1
  })
  const steps = ARROW_STEPS
  for (let step = 0; step < steps; step += 1) await page.keyboard.press('ArrowDown')
  const moved = await waitForState(
    page,
    () => railState(page),
    (state) => state.active === start + steps && state.preview !== null,
  )
  await page.keyboard.press('Enter')
  const entered = await awaitLanding(page, start + steps + 1)
  await page.keyboard.press('End')
  const last = QA_SESSIONS.sixty.prompts - 1
  const end = await waitForState(
    page,
    () => railState(page),
    (state) => state.active === last,
  )
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  const home = await awaitLanding(page, 1)
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  return {
    name: 'Keyboard: arrows, End and Home move between markers, Enter goes to the prompt',
    pass: start >= 0 && moved.accepted && entered.landed && end.accepted && home.landed,
    detail: `tab stop ${String(start)}, arrows ${String(moved.accepted)}, Enter ${String(entered.landed)}, End ${String(end.accepted)}, Home then Enter ${String(home.landed)}`,
  }
}

export async function checkWheel(context: QaContext) {
  const { page } = context
  await openQaSession(context, 'eight')
  await pressMarker(context, QA_SESSIONS.eight.prompts - 1)
  await hoverMarker(context, EARLY_PROMPT)
  await page.evaluate(() => {
    window.railQaWheel = 0
    const sum = (event: WheelEvent) => {
      window.railQaWheel = (window.railQaWheel ?? 0) + event.deltaY
    }
    window.addEventListener('wheel', sum, { capture: true, passive: true })
  })
  const before = (await railState(page)).scrollTop
  await page.mouse.wheel(0, WHEEL_DISTANCE_PX)
  await waitForState(
    page,
    () => railState(page),
    (state) => state.scrollTop !== before,
  )
  await page.waitForTimeout(SHORT_SESSION_WAIT_MS)
  const moved = (await railState(page)).scrollTop - before
  const wheeled = await page.evaluate(() => window.railQaWheel ?? 0)
  await parkPointer(page)
  return {
    name: 'A wheel over the rail scrolls the transcript by the same distance',
    pass: moved < 0 && Math.abs(moved - wheeled) <= WHEEL_TOLERANCE_PX,
    detail: `wheel ${String(wheeled)}px, transcript ${String(moved)}px`,
  }
}

export async function checkHugeSession(context: QaContext) {
  await openQaSession(context, 'huge')
  const { prompts } = QA_SESSIONS.huge
  const opened = await waitForState(
    context.page,
    () => railState(context.page),
    (state) => state.markers === prompts,
  )
  const previewed = EARLY_PROMPT
  await hoverMarker(context, previewed - 1)
  const preview = await previewOf(context, previewed)
  await screenshot(context, '04-1500-prompts-preview')
  const jump = await pressMarker(context, previewed - 1)
  await screenshot(context, '05-1500-prompts-jumped')
  await parkPointer(context.page)
  return {
    name: '1,500 prompts: every marker, and a preview and a jump for a prompt not loaded yet',
    pass:
      opened.accepted &&
      opened.value.mountedRows < HUGE_MOUNTED_ROWS_MAX &&
      preview.accepted &&
      jump.landed,
    detail: `${String(opened.value.markers)} markers over ${String(opened.value.mountedRows)} mounted rows, preview ${String(preview.accepted)}, ${describeJump(jump)}`,
  }
}

export async function checkNarrowWindow(context: QaContext) {
  const { page } = context
  await openQaSession(context, 'sixty')
  const { prompts } = QA_SESSIONS.sixty
  const shown = (state: { readonly markers: number }) => state.markers === prompts
  const before = await waitForState(page, () => railState(page), shown)
  await setViewport(context, NARROW_WINDOW)
  const narrow = await waitForState(
    page,
    () => railState(page),
    (state) => state.markers === 0,
  )
  await screenshot(context, '06-narrow-window')
  await setViewport(context, WIDE_WINDOW)
  const wide = await waitForState(page, () => railState(page), shown)
  return {
    name: 'A window with no gutter beside the conversation hides the rail; it returns with room',
    pass: before.accepted && narrow.accepted && wide.accepted,
    detail: `shown ${String(before.accepted)}, hidden at ${String(NARROW_WINDOW.width)}px ${String(narrow.accepted)}, shown again ${String(wide.accepted)}`,
  }
}

export async function checkReducedMotion(context: QaContext) {
  const { page } = context
  await openQaSession(context, 'eight')
  const from = EARLY_PROMPT
  await pressMarker(context, from - 1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  try {
    const jump = await pressMarker(context, from)
    return {
      name: 'Reduced motion: a near jump is instant and nothing lights up',
      pass: jump.landed && jump.positions <= JUMP_MAX_POSITIONS && !jump.flashed,
      detail: describeJump(jump),
    }
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await parkPointer(page)
  }
}
