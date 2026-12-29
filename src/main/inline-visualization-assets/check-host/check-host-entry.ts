import { createCheckHost, type CheckHostSnapshot } from './check-host'

/**
 * The script of the page a Visualization check loads (visualization-check-host-page.ts). The page
 * passes its values as data on this script's element, and the check reads the page through
 * `window.visualizationCheckHost`.
 */

interface VisualizationCheckHostApi {
  readonly snapshot: () => CheckHostSnapshot
  readonly pingNow: () => void
}

const DEFAULT_UNRESPONSIVE_MS = 10_000
const DEFAULT_HEARTBEAT_MS = 5_000
const DEFAULT_LOAD_CAP_MS = 60_000

function numberData(element: HTMLElement | null, name: string, fallback: number) {
  const value = Number(element?.dataset[name])
  return Number.isFinite(value) && value > 0 ? value : fallback
}

function themeData(element: HTMLElement | null) {
  try {
    const parsed: unknown = JSON.parse(element?.dataset.theme ?? 'null')
    return parsed
  } catch {
    return null
  }
}

function startVisualizationCheckHost() {
  const script = document.currentScript instanceof HTMLElement ? document.currentScript : null
  const frameUrl = script?.dataset.frameUrl ?? ''
  const iframe = document.createElement('iframe')
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  iframe.setAttribute('referrerpolicy', 'no-referrer')
  iframe.setAttribute('title', 'Visualization check')
  iframe.style.cssText = 'display:block;width:100%;height:320px;border:0;background:transparent'
  document.body.append(iframe)
  const frameWindow = iframe.contentWindow
  const host = createCheckHost({
    timers: {
      setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
      clearTimeout: (timer) => {
        if (typeof timer === 'number') window.clearTimeout(timer)
      },
      setInterval: (callback, delayMs) => window.setInterval(callback, delayMs),
      clearInterval: (timer) => {
        if (typeof timer === 'number') window.clearInterval(timer)
      },
    },
    unresponsiveMs: numberData(script, 'unresponsiveMs', DEFAULT_UNRESPONSIVE_MS),
    heartbeatMs: numberData(script, 'heartbeatMs', DEFAULT_HEARTBEAT_MS),
    loadCapMs: numberData(script, 'loadCapMs', DEFAULT_LOAD_CAP_MS),
    postToFrame: (message) => frameWindow?.postMessage(message, '*'),
    theme: themeData(script),
  })
  window.addEventListener('message', (event) => {
    if (event.source !== frameWindow) return
    host.handleMessage(event.data)
    // The window sizes the frame to the height it reports.
    const { height } = host.snapshot()
    if (height !== null) iframe.style.height = `${String(height)}px`
  })
  iframe.addEventListener('load', host.frameLoaded)
  host.begin()
  iframe.src = frameUrl
  const api: VisualizationCheckHostApi = { snapshot: host.snapshot, pingNow: host.pingNow }
  Object.defineProperty(window, 'visualizationCheckHost', { value: api })
}

startVisualizationCheckHost()
