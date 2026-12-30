import { safeDecodeUnknown } from '@shared/schema'
import {
  decodeInlineVisualizationSaveOrOpenInput,
  decodeInlineVisualizationUnregisterInput,
  inlineVisualizationFrameRegisterInputSchema,
} from '@shared/schemas/inline-visualization'
import * as Effect from 'effect/Effect'
import { decodeInlineVisualizationDownload } from '../application/inline-visualization-download'
import { browserWindowFromWebContents, showSaveDialog } from '../desktop-ui'
import { reportError } from '../error-reporting'
import { shouldPurgeVisualizationFramesForNavigation } from '../inline-visualization-owner-lifecycle'
import { recordInlineVisualizationOutcome } from '../inline-visualization-outcome'
import {
  registerInlineVisualizationFrame,
  RESTORED_STATE_REFUSAL,
  unregisterInlineVisualizationFrame,
  unregisterInlineVisualizationFramesForOwner,
} from '../inline-visualization-protocol'
import type {
  RendererSurface,
  RendererSurfaceNavigationStart,
} from '../ports/desktop-shell/renderer-surfaces'
import { typedHandle } from './typed-ipc'
import { withFileSystem } from '../platform/platform-file-errors'

const monitoredRendererOwners = new Map<number, RendererSurface>()
let standaloneBrowserOpened = false

function monitorRendererOwner(sender: RendererSurface) {
  if (monitoredRendererOwners.has(sender.id)) return
  monitoredRendererOwners.set(sender.id, sender)
  const purge = () => unregisterInlineVisualizationFramesForOwner(sender.id)
  const onNavigation = (details: RendererSurfaceNavigationStart) => {
    if (shouldPurgeVisualizationFramesForNavigation(details)) purge()
  }
  const stopMonitoring = () => {
    sender.removeListener('did-start-navigation', onNavigation)
    sender.removeListener('render-process-gone', onRenderProcessGone)
    sender.removeListener('destroyed', onDestroyed)
    monitoredRendererOwners.delete(sender.id)
    if (monitoredRendererOwners.size === 0 && standaloneBrowserOpened) {
      standaloneBrowserOpened = false
      void import('../inline-visualization-open-in-browser')
        .then(({ closeStandaloneVisualizationBrowserServer }) =>
          closeStandaloneVisualizationBrowserServer(),
        )
        .catch(() => undefined)
    }
  }
  const onRenderProcessGone = () => {
    purge()
    stopMonitoring()
  }
  const onDestroyed = () => {
    purge()
    stopMonitoring()
  }
  sender.on('did-start-navigation', onNavigation)
  sender.once('render-process-gone', onRenderProcessGone)
  sender.once('destroyed', onDestroyed)
}

/** OpenWaggle's own code refused a registration: a fixed message, never the input (ADR 0111). */
function reportRegistrationFailure() {
  reportError(new Error('Inline visualization frame registration failed'), 'application')
}

function decodeSaveOrOpen(value: unknown) {
  const decoded = decodeInlineVisualizationSaveOrOpenInput(value)
  if (!decoded.success) throw new Error(decoded.issues.join('; '))
  return decoded.data
}

export function registerInlineVisualizationFrameHandlers() {
  typedHandle('visualizations:register-frame', (event, input: unknown) =>
    Effect.gen(function* () {
      const decoded = safeDecodeUnknown(inlineVisualizationFrameRegisterInputSchema, input)
      if (!decoded.success) {
        reportRegistrationFailure()
        return yield* Effect.fail(new Error(decoded.issues.join('; ')))
      }
      monitorRendererOwner(event.sender)
      return yield* Effect.try({
        try: () => registerInlineVisualizationFrame(decoded.data, event.sender.id),
        catch: (cause) => {
          // A state the page reported that was too large is the page's doing, not OpenWaggle's.
          if (!(cause instanceof Error && cause.message === RESTORED_STATE_REFUSAL)) {
            reportRegistrationFailure()
          }
          return cause instanceof Error ? cause : new Error(String(cause))
        },
      })
    }),
  )
  typedHandle('visualizations:unregister-frame', (event, input: unknown) =>
    Effect.gen(function* () {
      const decoded = decodeInlineVisualizationUnregisterInput(input)
      if (!decoded.success) return yield* Effect.fail(new Error(decoded.issues.join('; ')))
      // The same call carries the outcome of a visualization that stopped being shown (ADR 0111),
      // so the preload needs no method of its own.
      if ('outcome' in decoded.data) recordInlineVisualizationOutcome(decoded.data.outcome)
      else unregisterInlineVisualizationFrame(decoded.data, event.sender.id)
    }),
  )
  typedHandle('visualizations:save-download', (event, input: unknown) =>
    Effect.tryPromise({
      try: async () => {
        const decoded = decodeSaveOrOpen(input)
        if ('openInBrowser' in decoded) {
          monitorRendererOwner(event.sender)
          standaloneBrowserOpened = true
          const { openInlineVisualizationInBrowser } =
            await import('../inline-visualization-open-in-browser')
          return openInlineVisualizationInBrowser(decoded.openInBrowser)
        }
        const download = decodeInlineVisualizationDownload(decoded)
        const result = await showSaveDialog(browserWindowFromWebContents(event.sender), {
          defaultPath: download.suggestedName,
          title: 'Save visualization download',
        })
        if (result.canceled || !result.filePath) return false
        const filePath = result.filePath
        await withFileSystem((fs) => fs.writeFile(filePath, download.contents))
        return true
      },
      catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
    }),
  )
}
