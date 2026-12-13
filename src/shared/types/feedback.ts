import type { AgentErrorInfo } from './errors'

export type FeedbackCategory = 'bug' | 'feature' | 'question'

export interface FeedbackPayload {
  readonly title: string
  readonly description: string
  readonly category: FeedbackCategory
  readonly includeSystemInfo: boolean
  readonly includeLogs: boolean
  readonly includeErrorContext: boolean
  readonly includeLastMessage: boolean
  readonly includeModelInfo: boolean
  /** Pre-resolved renderer context for attachment sections */
  readonly lastUserMessage?: string
  readonly lastErrorContext?: AgentErrorInfo
  readonly activeModel?: string
  readonly activeProvider?: string
}

export interface GhCliStatus {
  readonly available: boolean
  readonly authenticated: boolean
}

export interface DiagnosticsInfo {
  readonly os: string
  readonly appVersion: string
  readonly electronVersion: string
  readonly nodeVersion: string
  readonly arch: string
}

/** What the Session Host reports about itself: its versions and the recent lines of its log. */
export interface SessionHostDiagnostics extends DiagnosticsInfo {
  /** The Host log file the lines come from, by name only. */
  readonly logName: string
  /** Distinct recent lines, with secrets and the Host's home folder removed; empty if none. */
  readonly recentLogs: string
}

export type FeedbackSubmitResult =
  | {
      readonly success: true
      readonly issueUrl?: string
    }
  | {
      readonly success: false
      readonly error?: string
    }
