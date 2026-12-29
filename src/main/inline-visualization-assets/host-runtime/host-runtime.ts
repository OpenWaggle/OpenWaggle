import { installErrorReporting } from './error-reporting'
import { followUpSender } from './follow-ups'
import type { InlineVisualizationFrame, PostToHost } from './frame'
import { listenToHost, type PendingFollowUps } from './host-messages'
import { installLinks } from './links'
import { installLucidePlaceholder } from './lucide-placeholder'
import { bridgeReducedMotion } from './reduced-motion'
import { sizeReporter } from './size-reporting'
import { installTabs } from './tabs'
import { installTooltips } from './tooltips'
import {
  currentTrustedClickReader,
  trustedInteractionReader,
  trustedUserActivationReader,
} from './trusted-input'
import { visualizationStateApi } from './visualization-state'

const OBSERVED_MUTATIONS: MutationObserverInit = {
  attributes: true,
  attributeFilter: ['class', 'style', 'hidden', 'open'],
  childList: true,
  subtree: true,
  characterData: true,
}

/** What the frame document hands the runtime, as data on the script element that loads it. */
export interface InlineVisualizationHostRuntimeOptions {
  /** Lucide's runtime, loaded asynchronously into the placeholder `window.lucide`. */
  readonly lucideRuntimeUrl: string | null
}

/** `window.openai`, frozen, with a fresh copy of the latest state on every read. */
function defineOpenAiApi(
  frame: InlineVisualizationFrame,
  api: {
    readonly sendFollowUpMessage: (message: unknown) => Promise<boolean>
    readonly setVisualizationState: (state: unknown) => boolean
    readonly readVisualizationState: () => unknown
  },
) {
  const { sendFollowUpMessage, setVisualizationState } = api
  Object.defineProperty(frame, 'openai', {
    configurable: false,
    enumerable: true,
    writable: false,
    value: Object.freeze(
      Object.defineProperties(
        { sendFollowUpMessage, setVisualizationState },
        { visualizationState: { enumerable: true, get: api.readVisualizationState } },
      ),
    ),
  })
}

/** A source the host could not read reports why; the host then shows its fallback. */
function reportSourceError(frame: InlineVisualizationFrame, post: PostToHost) {
  const sourceError = frame.document.querySelector<HTMLMetaElement>(
    'meta[name="openwaggle-visualization-error"]',
  )
  if (sourceError) {
    post('openwaggle:inline-visualization:error', {
      reason: sourceError.content || 'read-failed',
    })
  }
}

function observeSize(frame: InlineVisualizationFrame, scheduleSizeReport: () => void) {
  const body = frame.document.body
  if (!body) return
  if (frame.ResizeObserver) new frame.ResizeObserver(scheduleSizeReport).observe(body)
  if (frame.MutationObserver) {
    new frame.MutationObserver(scheduleSizeReport).observe(body, OBSERVED_MUTATIONS)
  }
}

/**
 * The trusted runtime of an inline visualization frame. It runs from the document head before
 * fragment code, posts a bootstrap carrying a fresh capability, and from then on is the fragment's
 * only channel to the host: `window.openai`, size and theme, links, downloads and errors. Every
 * message it posts carries the capability, so the host can tell it from fragment messages.
 */
export function startInlineVisualizationHostRuntime(
  frame: InlineVisualizationFrame,
  options: InlineVisualizationHostRuntimeOptions,
) {
  const capability = frame.crypto.randomUUID()
  const parentPostMessage = frame.parent.postMessage.bind(frame.parent)
  const pendingFollowUps: PendingFollowUps = new Map()
  const hasTrustedUserActivation = trustedUserActivationReader(frame)
  const hasCurrentTrustedClick = currentTrustedClickReader(frame)
  const post: PostToHost = (type, payload = {}) => {
    parentPostMessage({ type, capability, ...payload }, '*')
  }
  post('openwaggle:inline-visualization:bootstrap')
  const lucide = installLucidePlaceholder(frame, options.lucideRuntimeUrl)
  const { reportSize, scheduleSizeReport } = sizeReporter(frame, post)
  const setHostReducedMotion = bridgeReducedMotion(frame)
  listenToHost(frame, { post, pendingFollowUps, setHostReducedMotion })
  const hideTooltip = installTooltips(frame)
  const { initializeTabs } = installTabs(frame, scheduleSizeReport)
  installLinks(frame, post, hasTrustedUserActivation)
  const state = visualizationStateApi(frame, post)
  defineOpenAiApi(frame, {
    sendFollowUpMessage: followUpSender(frame, {
      post,
      pendingFollowUps,
      hasCurrentTrustedClick,
      flushVisualizationState: state.flush,
    }),
    setVisualizationState: state.set,
    readVisualizationState: state.read,
  })
  frame.addEventListener('keydown', (event) => {
    if (!event.isTrusted || event.key !== 'Escape') return
    hideTooltip()
    post('openwaggle:inline-visualization:dismiss')
  })
  installErrorReporting(frame, post, trustedInteractionReader(frame))
  reportSourceError(frame, post)
  frame.addEventListener(
    'DOMContentLoaded',
    () => {
      initializeTabs()
      post('openwaggle:inline-visualization:ready')
      lucide.fragmentParsed()
      reportSize()
      observeSize(frame, scheduleSizeReport)
    },
    { once: true },
  )
  frame.addEventListener('load', scheduleSizeReport, { once: true })
}
