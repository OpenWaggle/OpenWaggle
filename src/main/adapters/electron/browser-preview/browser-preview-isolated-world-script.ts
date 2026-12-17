import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import type { WebContents } from 'electron'
import { runPlatformEffect } from '../../../platform/platform-services'

/** The element picker, which the main build emits beside the bundle (`main-worker-entries.ts`). */
export const BROWSER_PREVIEW_ELEMENT_PICKER_SCRIPT_FILE_NAME = 'browser-preview-element-picker.js'

type IsolatedWorldContents = Pick<WebContents, 'executeJavaScriptInIsolatedWorld'>

const emittedScripts = new Map<string, Promise<string>>()

/** An isolated-world script the main build emitted, read once from its path. */
export function readEmittedBrowserPreviewScript(scriptPath: string) {
  const cached = emittedScripts.get(scriptPath)
  if (cached !== undefined) return cached
  const read = runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* fs.readFileString(scriptPath, 'utf8')
    }),
  ).catch((error: unknown) => {
    emittedScripts.delete(scriptPath)
    throw error
  })
  emittedScripts.set(scriptPath, read)
  return read
}

interface IsolatedWorldRun {
  /** An emitted isolated-world script to run first, unmodified, by its path beside the bundle. */
  readonly scriptPath?: string
  /**
   * A typed, self-contained function that takes no arguments: its own text is what runs, and its
   * result is the run's. Data it needs reaches it some other way, never written into code.
   */
  readonly pageFunction: () => unknown
  /**
   * Asked after the script ran, right before the page function is sent: false skips the page
   * function and the run answers null. A caller that can be cancelled while the script loads uses
   * it so a cancellation landing between the two calls cannot be overtaken by the page function.
   */
  readonly beforePageFunction?: () => boolean
}

/**
 * The one way OpenWaggle runs its own code in a browser preview page's Electron isolated world,
 * which accepts only source text: an emitted, typed isolated-world script read from its file and
 * run unmodified, then a typed no-argument function's own text, called. Nothing is spliced in.
 */
export async function runBrowserPreviewIsolatedWorldScript(
  contents: IsolatedWorldContents,
  worldId: number,
  run: IsolatedWorldRun,
  readScript: (scriptPath: string) => Promise<string> = readEmittedBrowserPreviewScript,
) {
  if (run.scriptPath !== undefined) {
    // Its own run: the world keeps what the script defines for the call that follows.
    await contents.executeJavaScriptInIsolatedWorld(
      worldId,
      [{ code: await readScript(run.scriptPath) }],
      true,
    )
  }
  if (run.beforePageFunction?.() === false) return null
  const result: unknown = await contents.executeJavaScriptInIsolatedWorld(
    worldId,
    [{ code: `(${run.pageFunction.toString()})()` }],
    true,
  )
  return result
}
