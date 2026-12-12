import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import { isEnoent } from '@shared/utils/node-error'
import { mainWindow } from './app-windows'
import { desktopWindows } from './desktop-shell/desktop-windows'
import { createLogger } from './logger'
import type { DesktopWindow, WindowBounds } from './ports/desktop-shell/desktop-windows'
import { popOutWindowBounds } from './session-pop-out-placement'

const logger = createLogger('session-pop-out')

const PLACEMENT_FILE_NAME = 'session-pop-out-window.json'
const PLACEMENT_VERSION = 1 as const
/** A move or resize is written this long after the last one, or when the pop-out closes. */
export const POP_OUT_PLACEMENT_WRITE_DELAY_MS = 500

const placementFileSchema = Schema.Struct({
  version: Schema.Literal(PLACEMENT_VERSION),
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
})

/** The profile's file that keeps where the user last left a pop-out (decision 11). */
export function popOutPlacementFile(userDataRoot: string) {
  return join(userDataRoot, PLACEMENT_FILE_NAME)
}

/** Where a pop-out opens, and remembering where the user leaves it. */
export interface PopOutWindowPlacement {
  /** Where the next pop-out opens (`popOutWindowBounds`). */
  readonly openingBounds: () => WindowBounds
  /** Remembers where the user moves and resizes `window`; what it returns writes the last place. */
  readonly track: (window: DesktopWindow) => () => void
}

function readPlacement(file: string) {
  let raw: unknown
  try {
    raw = parseJsonUnknown(readFileSync(file, 'utf8'))
  } catch (error) {
    if (!isEnoent(error)) {
      logger.warn('The pop-out window place could not be read', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
    return null
  }
  const decoded = safeDecodeUnknown(placementFileSchema, raw)
  if (!decoded.success) {
    logger.warn('The pop-out window place is not in a form it can use', { issues: decoded.issues })
    return null
  }
  const { x, y, width, height } = decoded.data
  const bounds: WindowBounds = { x, y, width, height }
  return bounds
}

/** A write that failed leaves no temporary file beside the profile's. */
function removeQuietly(temporary: string) {
  try {
    rmSync(temporary, { force: true })
  } catch {
    // Nothing more to do: the next write replaces it.
  }
}

function writePlacement(file: string, bounds: WindowBounds) {
  const temporary = `${file}.${String(process.pid)}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(temporary, `${JSON.stringify({ version: PLACEMENT_VERSION, ...bounds })}\n`)
    renameSync(temporary, file)
  } catch (error) {
    removeQuietly(temporary)
    logger.warn('The pop-out window place could not be saved', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * Keeps the pop-out's last place in a file of its own under the profile (`userData`): the GUI
 * process has no database. It is read once, and written a moment after the user stops moving or
 * resizing the window, and when it closes.
 */
export function createPopOutPlacementMemory(file: string) {
  let saved: WindowBounds | null | undefined
  const remembered = () => {
    if (saved === undefined) saved = readPlacement(file)
    return saved
  }
  const placement: PopOutWindowPlacement = {
    openingBounds: () => {
      const main = mainWindow()
      return popOutWindowBounds({
        saved: remembered(),
        mainWindow: main ? desktopWindows.boundsOf(main) : null,
        workAreas: desktopWindows.displayWorkAreas(),
      })
    },
    track: (window) => {
      let unwritten: WindowBounds | null = null
      let timer: ReturnType<typeof setTimeout> | null = null
      const write = () => {
        if (timer !== null) clearTimeout(timer)
        timer = null
        if (unwritten === null) return
        saved = unwritten
        writePlacement(file, unwritten)
        unwritten = null
      }
      const stopWatching = desktopWindows.onBoundsChanged(window, () => {
        // Read now: by the time the write runs the window may be gone. Minimized, maximized or
        // full screen, it keeps the place it had.
        const place = desktopWindows.restingBoundsOf(window)
        if (place === null) return
        unwritten = place
        if (timer !== null) clearTimeout(timer)
        timer = setTimeout(write, POP_OUT_PLACEMENT_WRITE_DELAY_MS)
      })
      return () => {
        stopWatching()
        write()
      }
    },
  }
  return placement
}
