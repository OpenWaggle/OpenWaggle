import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerMainWindow } from '../app-windows'
import type { DesktopWindow, WindowBounds } from '../ports/desktop-shell/desktop-windows'
import { fakeDesktopWindow } from './desktop-window.test-harness'

interface ScreenState {
  workAreas: WindowBounds[]
  readonly bounds: Map<DesktopWindow, WindowBounds>
  /** Windows minimized, maximized or full screen: they have no resting place then. */
  readonly away: Set<DesktopWindow>
  readonly listeners: Map<DesktopWindow, () => void>
}

const screen: ScreenState = vi.hoisted(() => ({
  workAreas: [],
  bounds: new Map(),
  away: new Set(),
  listeners: new Map(),
}))
vi.mock('../desktop-shell/desktop-windows', () => ({
  desktopWindows: {
    boundsOf: (window: DesktopWindow) =>
      window.isDestroyed() ? null : (screen.bounds.get(window) ?? null),
    restingBoundsOf: (window: DesktopWindow) =>
      window.isDestroyed() || screen.away.has(window) ? null : (screen.bounds.get(window) ?? null),
    displayWorkAreas: () => screen.workAreas,
    onBoundsChanged: (window: DesktopWindow, listener: () => void) => {
      screen.listeners.set(window, listener)
      return () => screen.listeners.delete(window)
    },
  },
}))

const { createPopOutPlacementMemory, popOutPlacementFile, POP_OUT_PLACEMENT_WRITE_DELAY_MS } =
  await import('../session-pop-out-placement-memory')

const LAPTOP = { x: 0, y: 25, width: 1440, height: 875 }
const FIRST_PLACE = { x: 1440 - 420 - 24, y: 25 + 875 - 600 - 24, width: 420, height: 600 }

let directory = ''
let file = ''
/** Windows a test opened; each closes after it, which drops it from the window registry. */
const opened: (() => void)[] = []

function moveTo(window: DesktopWindow, bounds: WindowBounds) {
  screen.bounds.set(window, bounds)
  screen.listeners.get(window)?.()
}

const written = () => JSON.parse(readFileSync(file, 'utf8'))

/** A memory whose saved place has been read, as one made at startup is by the time it opens. */
async function readMemory() {
  const memory = createPopOutPlacementMemory(file)
  await memory.settled()
  return memory
}

beforeEach(() => {
  // Only the write delay's timer is faked: the file work runs on Effect, which schedules its
  // fibers with setImmediate.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  directory = mkdtempSync(join(tmpdir(), 'pop-out-placement-'))
  file = popOutPlacementFile(directory)
  screen.workAreas = [LAPTOP]
  screen.bounds.clear()
  screen.away.clear()
  screen.listeners.clear()
})

afterEach(() => {
  for (const close of opened.splice(0)) close()
  vi.restoreAllMocks()
  vi.useRealTimers()
  rmSync(directory, { recursive: true, force: true })
})

// The GUI process has no database; the place is a named file under userData.
describe('the pop-out’s remembered place', () => {
  it('opens the first time at the bottom right of the main window’s display', async () => {
    const main = fakeDesktopWindow()
    opened.push(main.close)
    registerMainWindow(main.window)
    screen.bounds.set(main.window, { x: 100, y: 100, width: 1200, height: 700 })
    expect((await readMemory()).openingBounds()).toEqual(FIRST_PLACE)
  })

  // The window is created while the read is under way; it must not wait for the disk.
  it('opens at the first place until the saved one has been read', async () => {
    writeFileSync(file, JSON.stringify({ version: 1, x: 20, y: 50, width: 520, height: 640 }))
    const memory = createPopOutPlacementMemory(file)

    expect(memory.openingBounds()).toEqual(FIRST_PLACE)
    await memory.settled()
    expect(memory.openingBounds()).toEqual({ x: 20, y: 50, width: 520, height: 640 })
  })

  it('keeps a place the user gave before the saved one was read', async () => {
    writeFileSync(file, JSON.stringify({ version: 1, x: 20, y: 50, width: 520, height: 640 }))
    const memory = createPopOutPlacementMemory(file)
    const { window } = fakeDesktopWindow()
    const stop = memory.track(window)

    moveTo(window, { x: 30, y: 60, width: 440, height: 420 })
    stop()
    await memory.settled()

    expect(memory.openingBounds()).toEqual({ x: 30, y: 60, width: 440, height: 420 })
    expect(written()).toEqual({ version: 1, x: 30, y: 60, width: 440, height: 420 })
  })

  it('writes where the user stops moving it, a moment later, and opens there next time', async () => {
    const memory = await readMemory()
    const { window } = fakeDesktopWindow()
    memory.track(window)

    moveTo(window, { x: 10, y: 40, width: 500, height: 600 })
    moveTo(window, { x: 20, y: 50, width: 520, height: 640 })
    expect(() => readFileSync(file)).toThrow()
    vi.advanceTimersByTime(POP_OUT_PLACEMENT_WRITE_DELAY_MS)
    await memory.settled()

    expect(written()).toEqual({ version: 1, x: 20, y: 50, width: 520, height: 640 })
    expect((await readMemory()).openingBounds()).toEqual({
      x: 20,
      y: 50,
      width: 520,
      height: 640,
    })
    expect(memory.openingBounds()).toEqual({ x: 20, y: 50, width: 520, height: 640 })
  })

  it('writes its last place when it closes before the delay ends', async () => {
    const memory = await readMemory()
    const page = fakeDesktopWindow()
    const stop = memory.track(page.window)

    moveTo(page.window, { x: 30, y: 60, width: 440, height: 420 })
    page.close()
    stop()
    await memory.settled()

    expect(written()).toEqual({ version: 1, x: 30, y: 60, width: 440, height: 420 })
    vi.advanceTimersByTime(POP_OUT_PLACEMENT_WRITE_DELAY_MS)
    await memory.settled()
    expect(written()).toEqual({ version: 1, x: 30, y: 60, width: 440, height: 420 })
  })

  // A maximized pop-out saved the whole work area as an ordinary window's size.
  it('keeps its last normal place while it is maximized, minimized or full screen', async () => {
    const memory = await readMemory()
    const { window } = fakeDesktopWindow()
    memory.track(window)

    moveTo(window, { x: 10, y: 40, width: 500, height: 600 })
    screen.away.add(window)
    moveTo(window, { x: 0, y: 25, width: 1440, height: 875 })
    vi.advanceTimersByTime(POP_OUT_PLACEMENT_WRITE_DELAY_MS)
    await memory.settled()

    expect(written()).toEqual({ version: 1, x: 10, y: 40, width: 500, height: 600 })
  })

  it('writes nothing for a pop-out the user never moved', async () => {
    const memory = await readMemory()
    const stop = memory.track(fakeDesktopWindow().window)
    stop()
    await memory.settled()
    expect(() => readFileSync(file)).toThrow()
  })

  it('opens at the first place when the saved one is on a display that is gone', async () => {
    writeFileSync(file, JSON.stringify({ version: 1, x: 2000, y: 300, width: 500, height: 700 }))
    expect((await readMemory()).openingBounds()).toEqual(FIRST_PLACE)
  })

  // A rename that fails (here the file's place is a directory) leaves no temporary file behind.
  it('leaves no temporary file when it cannot save', async () => {
    mkdirSync(file)
    const memory = await readMemory()
    const { window } = fakeDesktopWindow()
    const stop = memory.track(window)
    moveTo(window, { x: 10, y: 40, width: 500, height: 600 })
    stop()
    await memory.settled()
    expect(readdirSync(directory)).toEqual(['session-pop-out-window.json'])
  })

  it.each([
    ['not in the place’s form', '{"version":1,"x":"left"}'],
    ['not JSON', 'not json'],
  ])('ignores a file that is %s, and logs it', async (_name, content) => {
    // The real logger, read where it writes.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    writeFileSync(file, content)
    expect((await readMemory()).openingBounds()).toEqual(FIRST_PLACE)
    expect(warn).toHaveBeenCalledOnce()
  })
})
