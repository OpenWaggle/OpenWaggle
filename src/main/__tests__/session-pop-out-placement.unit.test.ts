import { describe, expect, it } from 'vitest'
import { popOutWindowBounds } from '../session-pop-out-placement'

const LAPTOP = { x: 0, y: 25, width: 1440, height: 875 }
const MONITOR = { x: 1440, y: 0, width: 2560, height: 1400 }

describe('popOutWindowBounds (decision 11)', () => {
  it('opens the first pop-out at the bottom right of the main window’s display', () => {
    const onMonitor = popOutWindowBounds({
      saved: null,
      mainWindow: { x: 2000, y: 200, width: 1200, height: 800 },
      workAreas: [LAPTOP, MONITOR],
    })
    expect(onMonitor).toEqual({
      x: 1440 + 2560 - 420 - 24,
      y: 1400 - 600 - 24,
      width: 420,
      height: 600,
    })

    const onLaptop = popOutWindowBounds({
      saved: null,
      mainWindow: { x: 100, y: 100, width: 1200, height: 700 },
      workAreas: [LAPTOP, MONITOR],
    })
    expect(onLaptop).toEqual({
      x: 1440 - 420 - 24,
      y: 25 + 875 - 600 - 24,
      width: 420,
      height: 600,
    })
  })

  it('uses the primary display when the main window is closed', () => {
    expect(
      popOutWindowBounds({ saved: null, mainWindow: null, workAreas: [MONITOR, LAPTOP] }),
    ).toEqual({ x: 1440 + 2560 - 420 - 24, y: 1400 - 600 - 24, width: 420, height: 600 })
  })

  it('uses a display the main window overlaps, when its centre is off every display', () => {
    const bounds = popOutWindowBounds({
      saved: null,
      mainWindow: { x: 3800, y: 1200, width: 600, height: 600 },
      workAreas: [LAPTOP, MONITOR],
    })
    expect(bounds.x).toBe(1440 + 2560 - 420 - 24)
  })

  it('opens where the user last left it, at that size', () => {
    const saved = { x: 300, y: 120, width: 560, height: 720 }
    expect(popOutWindowBounds({ saved, mainWindow: null, workAreas: [LAPTOP] })).toEqual(saved)
  })

  it('keeps a saved place that is partly on a display', () => {
    const saved = { x: 1300, y: 500, width: 420, height: 600 }
    expect(popOutWindowBounds({ saved, mainWindow: null, workAreas: [LAPTOP] })).toEqual(saved)
  })

  // One pixel on a display was enough, and the window could not be dragged back.
  it.each([
    [
      'only its bottom left corner is on the display',
      { x: -400, y: -560, width: 420, height: 600 },
    ],
    ['only a sliver of its header is', { x: 1380, y: 500, width: 420, height: 600 }],
    [
      'its header is above the work area, under the menu bar',
      { x: 300, y: 0, width: 420, height: 600 },
    ],
  ])('falls back to the first place when %s', (_case, saved) => {
    expect(popOutWindowBounds({ saved, mainWindow: null, workAreas: [LAPTOP] })).toEqual({
      x: 1440 - 420 - 24,
      y: 25 + 875 - 600 - 24,
      width: 420,
      height: 600,
    })
  })

  // The clamped size kept its place and hung 100 to 200px off screen.
  it('is made no larger than the display it opens on, and moved inside it', () => {
    const builtIn = { x: 0, y: 38, width: 1728, height: 999 }
    const saved = { x: 100, y: 100, width: 3000, height: 1800 }
    expect(popOutWindowBounds({ saved, mainWindow: null, workAreas: [builtIn] })).toEqual({
      x: 0,
      y: 38,
      width: 1728,
      height: 999,
    })
  })

  it('moves the whole window inside the display when one side was too large', () => {
    const tooWide = { x: 1500, y: 600, width: 3000, height: 1000 }
    expect(
      popOutWindowBounds({ saved: tooWide, mainWindow: null, workAreas: [LAPTOP, MONITOR] }),
    ).toEqual({ x: 1440, y: 400, width: 2560, height: 1000 })

    const tooTall = { x: 1300, y: 100, width: 420, height: 2000 }
    expect(popOutWindowBounds({ saved: tooTall, mainWindow: null, workAreas: [LAPTOP] })).toEqual({
      x: 1020,
      y: 25,
      width: 420,
      height: 875,
    })
  })

  // The laptop, listed first and holding 240px of the title, shrank and moved a window left mostly
  // on the monitor.
  it('sizes a window across two displays against the one holding most of it', () => {
    const acrossMostlyOnMonitor = { x: 1200, y: 100, width: 1400, height: 1200 }
    expect(
      popOutWindowBounds({
        saved: acrossMostlyOnMonitor,
        mainWindow: null,
        workAreas: [LAPTOP, MONITOR],
      }),
    ).toEqual(acrossMostlyOnMonitor)
  })

  it('moves a size grown to the minimum inside the display', () => {
    const saved = { x: 1300, y: 700, width: 200, height: 100 }
    expect(popOutWindowBounds({ saved, mainWindow: null, workAreas: [LAPTOP] })).toEqual({
      x: 1440 - 420,
      y: 25 + 875 - 400,
      width: 420,
      height: 400,
    })
  })

  it('falls back to the first place when the saved one is on a display that is gone', () => {
    const saved = { x: 2000, y: 300, width: 500, height: 700 }
    expect(
      popOutWindowBounds({
        saved,
        mainWindow: { x: 100, y: 100, width: 1200, height: 700 },
        workAreas: [LAPTOP],
      }),
    ).toEqual({ x: 1440 - 420 - 24, y: 25 + 875 - 600 - 24, width: 420, height: 600 })
  })

  it('never opens smaller than 420 × 400', () => {
    const saved = { x: 10, y: 40, width: 200, height: 100 }
    expect(popOutWindowBounds({ saved, mainWindow: null, workAreas: [LAPTOP] })).toEqual({
      x: 10,
      y: 40,
      width: 420,
      height: 400,
    })
  })

  it('starts at the corner of a display smaller than the default size', () => {
    const small = { x: 0, y: 0, width: 400, height: 500 }
    expect(popOutWindowBounds({ saved: null, mainWindow: null, workAreas: [small] })).toEqual({
      x: 0,
      y: 0,
      width: 420,
      height: 600,
    })
  })
})
