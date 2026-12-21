/**
 * Structured error types for the agent error pipeline.
 *
 * Errors are classified in the main process, transported through IPC
 * with a `code` field, and displayed in the renderer with user-friendly
 * messages and actionable suggestions.
 */

export type AgentErrorCode =
  | 'api-key-invalid'
  | 'session-expired'
  | 'insufficient-credits'
  | 'usage-limit-reached'
  | 'rate-limited'
  | 'provider-down'
  | 'model-not-found'
  | 'provider-unavailable'
  | 'connection-reset'
  | 'connection-corrupted'
  | 'session-not-found'
  | 'no-project'
  | 'persist-failed'
  | 'context-overflow'
  | 'runtime-package-manager-unavailable'
  | 'pi-session-file-deleted'
  | 'worktree-preparation-mismatch'
  | 'workspace-setup-blocked'
  | 'session-host-not-reached'
  | 'session-host-unanswered'
  | 'unknown'

export interface AgentErrorInfo {
  readonly code: AgentErrorCode
  readonly message: string
  readonly userMessage: string
  readonly suggestion?: string
  /**
   * The provider's own words, shown under the headline when they carry what the user needs, such
   * as when a usage limit resets or who can raise it.
   */
  readonly providerMessage?: string
  readonly retryable: boolean
}

// Domain logic re-exported from canonical location
export { classifyErrorMessage, isAgentErrorCode, makeErrorInfo } from '../domain/error-classifier'
