import type {
  InlineVisualizationFrameEndReason,
  InlineVisualizationFrameError,
} from './inline-visualization'

/** The widths a Visualization check renders at by default: phone, transcript, wide (ADR 0111). */
export const VISUALIZATION_CHECK_DEFAULT_WIDTHS = [360, 736, 1024] as const

export type VisualizationCheckAppearance = 'light' | 'dark'

/**
 * One problem a Visualization check found. A `failure` is what makes a check fail and, when the
 * host ran it, what queues an automatic fix: an uncaught error, a script or module that did not
 * load, a blank result, a frame the host would end, or a static rule the source breaks that stops
 * it from showing. A `warning` is reported to the agent but fails nothing.
 */
export interface VisualizationCheckFinding {
  readonly severity: 'failure' | 'warning'
  /** A stable identifier, for example `uncaught-error`, `blank-render`, `viewport-height-unit`. */
  readonly code: string
  /** What is wrong and how to fix it, written for the agent. */
  readonly message: string
  readonly line?: number
}

/** The page at one width and appearance. */
export interface VisualizationCheckRender {
  readonly width: number
  readonly appearance: VisualizationCheckAppearance
  readonly contentHeight: number
  /** PNG, base64. Absent when the check ran without a browser. */
  readonly screenshotBase64?: string
}

/** Whether the Host's headless browser could render the page (ADR 0094). */
export type VisualizationCheckBrowser =
  | { readonly state: 'ready' }
  | { readonly state: 'installing'; readonly progress?: string }
  | { readonly state: 'unavailable'; readonly reason: string }

export interface VisualizationCheckResult {
  /**
   * `clean`: rendered and found no failure. `failed`: at least one failure. `static-only`: the
   * browser was not ready, so only the static rules ran and found no failure.
   */
  readonly status: 'clean' | 'failed' | 'static-only'
  /** SHA-256 of the source bytes the check read, so a later reference can tell it was checked. */
  readonly sourceSha256: string
  readonly findings: readonly VisualizationCheckFinding[]
  /** Runtime errors the frame reported, as the transcript frame would report them. */
  readonly errors: readonly InlineVisualizationFrameError[]
  /** Set when the transcript frame would be ended. */
  readonly wouldEnd?: InlineVisualizationFrameEndReason
  readonly renders: readonly VisualizationCheckRender[]
  readonly browser: VisualizationCheckBrowser
  /** The exact `visualize{...}` line to put in the reply; only when the status is not `failed`. */
  readonly referenceLine?: string
}
