import type { CDPSession, ElectronApplication, Page } from '@playwright/test'
import { QA_SESSIONS, type QaSessionName } from './seed'

/** What the prompt rail QA drives: the hidden app's window and a debugger session on it. */
export interface QaContext {
  /** The Electron main process, or null where the app is driven over CDP alone. */
  readonly app: ElectronApplication | null
  readonly page: Page
  readonly cdp: CDPSession
  readonly outputDir: string
  /** True once the window could not take the asked size and the page is laid out by override. */
  viewportOverride: boolean
  /** The frame interval the page gets. */
  readonly frameMs: number
  /**
   * Whether the system asks for reduced motion. The QA tells the page it does not, so the rail
   * animates everywhere, but Chromium still skips a smooth scroll's animation on such a system.
   */
  readonly reducedMotion: boolean
  /** Whether Chromium animates a smooth scroll here at all (`smoothScrollAnimates`). */
  readonly smoothScroll: boolean
}

export const WIDE_WINDOW = { width: 1720, height: 1000 } as const
/** With the sidebar open, a window this wide leaves the conversation no gutter. */
export const NARROW_WINDOW = { width: 1000, height: 1000 } as const
const POLL_MS = 25
const RESIZE_TIMEOUT_MS = 2000
const SETTLE_MS = 400
const SHOT_TIMEOUT_MS = 10_000
const SMOOTH_PROBE_PX = 100
/** A hidden window under Xvfb paints about once a second, so every wait allows for that. */
export const STEP_TIMEOUT_MS = 30_000
const MARKER_POINT_INSET_PX = 10
const HALVES = 2

export interface RailState {
  readonly markers: number
  readonly lit: readonly number[]
  readonly active: number
  readonly scrubbing: boolean
  readonly preview: string | null
  readonly scrollTop: number
  readonly mountedRows: number
  /** The prompt bubbles in the viewport: their text and distance below the transcript's top. */
  readonly bubbles: readonly {
    readonly top: number
    readonly text: string
    readonly animated: boolean
  }[]
}

export function railState(page: Page) {
  return page.evaluate(() => {
    const list = document.querySelector('.prompt-rail-list')
    const markers = list ? [...list.children] : []
    const scroller = document.querySelector('[role="log"][aria-label="Chat messages"]')
    const top = scroller?.getBoundingClientRect().top ?? 0
    const height = scroller?.clientHeight ?? 0
    const state: RailState = {
      markers: markers.length,
      lit: markers.flatMap((marker, index) =>
        marker.getAttribute('aria-current') === 'true' ? [index] : [],
      ),
      active: markers.findIndex((marker) => marker.hasAttribute('data-active')),
      scrubbing: list?.hasAttribute('data-scrubbing') ?? false,
      preview: document.querySelector('.prompt-rail [role="tooltip"]')?.textContent ?? null,
      scrollTop: Math.round(scroller?.scrollTop ?? 0),
      mountedRows: document.querySelectorAll('[data-transcript-row-key]').length,
      bubbles: [...document.querySelectorAll('[data-user-message-bubble]')]
        .map((bubble) => ({
          top: Math.round(bubble.getBoundingClientRect().top - top),
          text: bubble.textContent,
          animated: bubble.getAnimations().length > 0,
        }))
        .filter((bubble) => bubble.top > -height && bubble.top < height),
    }
    return state
  })
}

/** Polls `read` until `accept` passes; the last reading comes back either way. */
export async function waitForState<T>(
  page: Page,
  read: () => Promise<T>,
  accept: (value: T) => boolean,
  timeoutMs = STEP_TIMEOUT_MS,
) {
  const started = Date.now()
  let value = await read()
  while (!accept(value) && Date.now() - started < timeoutMs) {
    await page.waitForTimeout(POLL_MS)
    value = await read()
  }
  return { value, accepted: accept(value), elapsedMs: Date.now() - started }
}

/** A point on marker `index`, scrolled into the rail's view first. */
export function markerPoint(page: Page, index: number) {
  return page.evaluate(
    ({ markerIndex, inset, halves }) => {
      const marker = document.querySelector('.prompt-rail-list')?.children[markerIndex]
      if (!marker) throw new Error(`The rail has no marker ${String(markerIndex)}.`)
      marker.scrollIntoView({ block: 'nearest' })
      const box = marker.getBoundingClientRect()
      return { x: box.left + inset, y: box.top + box.height / halves }
    },
    { markerIndex: index, inset: MARKER_POINT_INSET_PX, halves: HALVES },
  )
}

/** Moves the pointer off the rail, over the conversation. */
export async function parkPointer(page: Page) {
  await page.mouse.move(WIDE_WINDOW.width / HALVES, WIDE_WINDOW.height / HALVES)
}

export async function openQaSession(context: QaContext, name: QaSessionName) {
  const { page } = context
  const { title } = QA_SESSIONS[name]
  await parkPointer(page)
  await page
    .getByRole('navigation', { name: 'Sidebar' })
    .getByRole('button', { name: title, exact: true })
    .first()
    .click()
  await page
    .locator('header')
    .getByText(title, { exact: true })
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS })
  const hide = page.getByRole('button', { name: 'Hide Session Summary', exact: true })
  if ((await hide.count()) > 0) await hide.click()
  await page
    .getByRole('log', { name: 'Chat messages' })
    .locator('[data-user-message-bubble]')
    .first()
    .waitFor({ timeout: STEP_TIMEOUT_MS })
  await page.waitForTimeout(SETTLE_MS)
}

/**
 * Lays the page out at `size`. A window cannot grow past a small CI display, so when the window
 * does not take the size the page is laid out at it by a device-metrics override instead.
 */
export async function setViewport(
  context: QaContext,
  size: { readonly width: number; readonly height: number },
) {
  const { app, page, cdp } = context
  if (!app) context.viewportOverride = true
  if (app && !context.viewportOverride) {
    await app.evaluate(({ BrowserWindow }, bounds) => {
      BrowserWindow.getAllWindows()[0]?.setBounds(bounds)
    }, size)
    const resized = await waitForState(
      page,
      () => page.evaluate(() => window.innerWidth),
      (width) => width === size.width,
      RESIZE_TIMEOUT_MS,
    )
    context.viewportOverride = !resized.accepted
  }
  if (context.viewportOverride) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      ...size,
      deviceScaleFactor: 1,
      mobile: false,
    })
  }
  await page.waitForTimeout(SETTLE_MS)
}

/** Evidence only: a hidden window that paints once a second can time a screenshot out. */
export async function screenshot(context: QaContext, name: string) {
  await context.page
    .screenshot({
      path: `${context.outputDir}/${name}.png`,
      scale: 'css',
      timeout: SHOT_TIMEOUT_MS,
    })
    .catch((error: unknown) => {
      console.warn(`[rail-qa] no screenshot ${name}: ${String(error).split('\n')[0] ?? ''}`)
    })
}

/** The frame interval the page really gets, which decides how long a frame-bound step takes. */
export function frameIntervalMs(page: Page, frames: number) {
  return page.evaluate(async (count) => {
    const started = performance.now()
    for (let frame = 0; frame < count; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    return (performance.now() - started) / count
  }, frames)
}

/**
 * Whether Chromium animates `scrollBy({ behavior: 'smooth' })` here. On a system without rich
 * animation, such as a remote Windows session, it applies the whole scroll at once, and then a
 * near jump cannot glide whatever the rail asks for.
 */
export function smoothScrollAnimates(page: Page) {
  return page.evaluate((distance) => {
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px;overflow:auto'
    const content = document.createElement('div')
    content.style.height = `${String(distance * distance)}px`
    probe.append(content)
    document.body.append(probe)
    probe.scrollBy({ top: distance, behavior: 'smooth' })
    const appliedAtOnce = probe.scrollTop >= distance
    probe.remove()
    return !appliedAtOnce
  }, SMOOTH_PROBE_PX)
}
