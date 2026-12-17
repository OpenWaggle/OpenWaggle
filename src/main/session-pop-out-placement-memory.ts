import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { mainWindow } from './app-windows'
import { desktopWindows } from './desktop-shell/desktop-windows'
import { createLogger } from './logger'
import { platformPath, runPlatformEffect } from './platform/platform-services'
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
  return platformPath().join(userDataRoot, PLACEMENT_FILE_NAME)
}

/** Where a pop-out opens, and remembering where the user leaves it. */
export interface PopOutWindowPlacement {
  /** Where the next pop-out opens (`popOutWindowBounds`). */
  readonly openingBounds: () => WindowBounds
  /** Remembers where the user moves and resizes `window`; what it returns writes the last place. */
  readonly track: (window: DesktopWindow) => () => void
}

/** The file-backed placement, which can say when its file work is done. */
export interface PopOutPlacementMemory extends PopOutWindowPlacement {
  /** Settles once the saved place has been read and every place given so far written. */
  readonly settled: () => Promise<void>
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function decodePlacement(text: string) {
  let raw: unknown
  try {
    raw = parseJsonUnknown(text)
  } catch (error) {
    logger.warn('The pop-out window place could not be read', { error: errorMessage(error) })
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

function readPlacement(file: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.readFileString(file, 'utf8')
  }).pipe(
    Effect.map(decodePlacement),
    Effect.catch((error) =>
      Effect.sync(() => {
        if (error.reason._tag !== 'NotFound') {
          logger.warn('The pop-out window place could not be read', { error: error.message })
        }
        return null
      }),
    ),
  )
}

/** Writes beside the file, then renames, so a reader never sees half a place. */
function writePlacement(file: string, bounds: WindowBounds) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const temporary = `${file}.${globalThis.crypto.randomUUID()}.tmp`
    yield* fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(
      Effect.andThen(
        fs.writeFileString(
          temporary,
          `${JSON.stringify({ version: PLACEMENT_VERSION, ...bounds })}\n`,
        ),
      ),
      Effect.andThen(fs.rename(temporary, file)),
      // A write that failed leaves no temporary file beside the profile's.
      Effect.tapError(() => Effect.ignore(fs.remove(temporary, { force: true }))),
    )
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.warn('The pop-out window place could not be saved', { error: error.message }),
      ),
    ),
  )
}

/**
 * Keeps the pop-out's last place in a file of its own under the profile (`userData`): the GUI
 * process has no database. It is read ahead, when the memory is made at startup, so the window
 * being created never waits: until the read arrives a pop-out opens at the first place, as with
 * no file. A place is written a moment after the user stops moving or resizing the window, and
 * when it closes, each write after the one before.
 */
export function createPopOutPlacementMemory(file: string) {
  let saved: WindowBounds | null = null
  let movedSinceStart = false
  const read = runPlatformEffect(readPlacement(file)).then((bounds) => {
    // A place the user gave meanwhile is newer than the file's.
    if (!movedSinceStart) saved = bounds
  })
  let writes: Promise<void> = Promise.resolve()
  const placement: PopOutPlacementMemory = {
    settled: () => Promise.all([read, writes]).then(() => undefined),
    openingBounds: () => {
      const main = mainWindow()
      return popOutWindowBounds({
        saved,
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
        const place = unwritten
        saved = place
        movedSinceStart = true
        writes = writes.then(() => runPlatformEffect(writePlacement(file, place)))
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
