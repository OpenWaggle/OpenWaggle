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

export interface InlineVisualizationDownloadInput {
  readonly suggestedName: string
  readonly mimeType: string
  readonly base64Data: string
}

/**
 * An error a visualization frame reported without ending (ADR 0111). `message` is the fragment's
 * own text, trimmed by the frame runtime; it stays on this machine.
 */
export interface InlineVisualizationFrameError {
  /** A thrown error, an unhandled rejection, a resource that failed to load, or a refused request. */
  readonly kind: 'script-error' | 'unhandled-rejection' | 'load-failed' | 'request-refused'
  /** Before the fragment finished its first render, or after the person interacted with it. */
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
