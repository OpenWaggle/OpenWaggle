import type { WorkspaceKind } from './git'
import type { JsonValue } from './json'

export interface InlineVisualizationReference {
  readonly path: string
  readonly title?: string
  readonly mode?: 'wide'
}

export interface InlineVisualizationFrameRegisterInput {
  readonly frameId: string
  readonly reducedMotion: boolean
  readonly sessionId: string
  readonly sourcePath: string
  /**
   * The state this visualization last reported, restored into a reloaded frame as
   * `window.openai.visualizationState` so a parked or remounted frame can keep the user's choices.
   */
  readonly restoredState?: JsonValue | null
}

export interface InlineVisualizationFrameRegisterResult {
  readonly frameUrl: string
  readonly registrationId: string
}

export interface InlineVisualizationFrameUnregisterInput {
  readonly frameId: string
  readonly registrationId: string
}

/** Why a visualization's source could not be read. */
export type InlineVisualizationUnavailableReason = Extract<
  InlineVisualizationReadResult,
  { readonly status: 'unavailable' }
>['reason']

/**
 * What the window saw of one visualization it showed, sent once when it stops showing it (ADR
 * 0111). It crosses to the desktop's main process only, which reduces it to the structured
 * `visualization.shown` summary and drops the rest: `errors` keep the fragment's own messages and
 * URLs, so nothing here may be stored or sent on.
 */
export interface InlineVisualizationOutcomeReport {
  readonly sessionId: string
  readonly sourcePath: string
  /** The `provider/model` reference of the reply that showed it, when the window knows it. */
  readonly model?: string
  /** The frame finished its first render. */
  readonly ready: boolean
  /** The errors it reported without ending, the first ones when there were many. */
  readonly errors: readonly InlineVisualizationFrameError[]
  readonly endReason?: InlineVisualizationFrameEndReason
  readonly unavailableReason?: InlineVisualizationUnavailableReason
}

/** The report call: it shares `visualizations:unregister-frame`, which the preload already carries. */
export interface InlineVisualizationOutcomeInput {
  readonly outcome: InlineVisualizationOutcomeReport
}

export interface InlineVisualizationDownloadInput {
  readonly suggestedName: string
  readonly mimeType: string
  readonly base64Data: string
}

/** Explicit user request to wrap a visualization fragment as standalone HTML and open it in the browser. */
export interface InlineVisualizationOpenInBrowserInput {
  readonly openInBrowser: {
    readonly sessionId: string
    readonly sourcePath: string
    readonly title: string
    readonly theme: 'light' | 'dark'
  }
}

/**
 * An error a visualization frame reported without ending (ADR 0111). `message` is the fragment's
 * own text, trimmed by the frame runtime; it stays on this machine.
 */
export interface InlineVisualizationFrameError {
  /** A thrown error, an unhandled rejection, a resource that failed to load, or a refused request. */
  readonly kind: 'script-error' | 'unhandled-rejection' | 'load-failed' | 'request-refused'
  /**
   * `load` until the frame sees its first trusted pointer, key or touch event, `interaction` after
   * it. It does not say whether the first render finished: a late error on a timer is still `load`.
   */
  readonly phase: 'load' | 'interaction'
  /** The built-in error constructor name (`TypeError`, ...) or `unknown`. */
  readonly errorType: string
  readonly message: string
  readonly line?: number
  readonly column?: number
  /** For `load-failed` and `request-refused`: the URL that failed or was refused. */
  readonly url?: string
}

/** Why the host ended a visualization frame, the only cases that still end one (ADR 0111). */
export type InlineVisualizationFrameEndReason = 'navigated' | 'protocol-lost' | 'unresponsive'

export interface InlineVisualizationSourceOwner {
  readonly id: string
  readonly projectPath: string | null
  readonly workspaceKind?: WorkspaceKind
  readonly worktreePath?: string | null
}

export type InlineVisualizationReadResult =
  | {
      readonly status: 'loaded'
      readonly contents: string
      readonly sizeBytes: number
    }
  | {
      readonly status: 'unavailable'
      readonly reason: 'invalid-path' | 'missing' | 'too-large' | 'read-failed' | 'session-missing'
    }
