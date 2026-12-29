import type { VisualizationCheckAppearance } from '@shared/types/inline-visualization-check'
import { escapeHtmlAttribute } from '../../inline-visualization-frame-document'
import checkHostScript from '../../inline-visualization-assets/check-host/check-host-entry?frame-runtime'
import { visualizationCheckTheme, VISUALIZATION_THEME_VALUES } from './visualization-check-theme'

/**
 * The fake origins a Visualization check serves from request routing (nothing listens there: the
 * `.invalid` names never resolve). The page and its frame are different sites so the frame runs
 * in a process of its own, as each transcript frame does, and a page that hangs cannot freeze the
 * page that is watching it.
 */
export const CHECK_PAGE_ORIGIN = 'https://check.openwaggle-check.invalid'
export const CHECK_FRAME_SUFFIX = 'openwaggle-visualization.invalid'
export const CHECK_ASSETS_ORIGIN = `https://assets.${CHECK_FRAME_SUFFIX}`
export const CHECK_HOST_SCRIPT_URL = `${CHECK_PAGE_ORIGIN}/check-host.js`

/** The host's own limits (inline-visualization-frame-liveness.ts). */
export const CHECK_UNRESPONSIVE_MS = 10_000
export const CHECK_HEARTBEAT_MS = 5_000
export const CHECK_LOAD_CAP_MS = 60_000

export function checkFrameOrigin(frameId: string) {
  return `https://frame-${frameId}.${CHECK_FRAME_SUFFIX}`
}

export function checkFrameDocumentUrl(frameId: string) {
  return `${checkFrameOrigin(frameId)}/document`
}

export function checkHostScriptSource() {
  return checkHostScript
}

/** The page that holds the frame and plays the window's host for it. */
export function checkHostPage(input: {
  readonly frameId: string
  readonly appearance: VisualizationCheckAppearance
  readonly unresponsiveMs?: number
  readonly heartbeatMs?: number
  readonly loadCapMs?: number
}) {
  const theme = JSON.stringify(visualizationCheckTheme(input.appearance))
  const background = VISUALIZATION_THEME_VALUES[input.appearance]['--color-bg']
  const attributes = [
    `src="${CHECK_HOST_SCRIPT_URL}"`,
    `data-frame-url="${escapeHtmlAttribute(checkFrameDocumentUrl(input.frameId))}"`,
    `data-theme="${escapeHtmlAttribute(theme)}"`,
    `data-unresponsive-ms="${String(input.unresponsiveMs ?? CHECK_UNRESPONSIVE_MS)}"`,
    `data-heartbeat-ms="${String(input.heartbeatMs ?? CHECK_HEARTBEAT_MS)}"`,
    `data-load-cap-ms="${String(input.loadCapMs ?? CHECK_LOAD_CAP_MS)}"`,
  ].join(' ')
  return `<!doctype html><html style="color-scheme:${input.appearance}"><head><meta charset="utf-8"><style>html,body{margin:0;background:${background}}</style></head><body><script ${attributes}></script></body></html>`
}
