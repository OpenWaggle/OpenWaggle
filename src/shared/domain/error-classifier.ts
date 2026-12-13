import type { AgentErrorCode } from '../types/errors'
import { isCorruptedConnectionError } from './corrupted-connection-error'
import { extractInnerErrorMessage } from './error-message-extraction'
import { PI_SESSION_FILE_PROBLEM } from './pi-session-file-messages'
import {
  isWorktreePreparationMessage,
  WORKTREE_PREPARATION_PROBLEM,
} from './worktree-preparation-messages'

interface ErrorCodeMeta {
  readonly userMessage: string
  readonly suggestion?: string
  readonly retryable: boolean
  /**
   * The error's own message says what happened and what to do, so it is shown from this text on,
   * without the `Error:` or wrapper text before it.
   */
  readonly messageFrom?: string
}

interface ErrorClassificationRule {
  readonly code: AgentErrorCode
  readonly matches: (lowerMessage: string) => boolean
}

export const ERROR_CODE_META: Record<AgentErrorCode, ErrorCodeMeta> = {
  'api-key-invalid': {
    userMessage: 'Invalid API key',
    suggestion: 'Check your API key in Settings.',
    retryable: false,
  },
  'session-expired': {
    userMessage: 'Provider credentials expired',
    suggestion:
      'Renew them, then try again. For an AWS SSO profile, run aws sso login for that profile. For a provider you signed in to, sign in again in Settings > Connections.',
    retryable: false,
  },
  'insufficient-credits': {
    userMessage: 'Insufficient API credits',
    suggestion:
      'Your credit balance is too low. Purchase more credits or try a different provider.',
    retryable: false,
  },
  'rate-limited': {
    userMessage: 'Rate limited by provider',
    suggestion: 'Wait a moment and try again.',
    retryable: true,
  },
  'provider-down': {
    userMessage: 'Provider is temporarily unavailable',
    suggestion: 'The provider may be experiencing issues. Try again shortly.',
    retryable: true,
  },
  'model-not-found': {
    userMessage: 'Model not found',
    suggestion: 'The selected model may not be available — try a different one.',
    retryable: false,
  },
  'provider-unavailable': {
    userMessage: 'Provider connection failed',
    suggestion:
      'Check that the provider is reachable. Long pauses may require a higher Pi HTTP idle timeout.',
    retryable: true,
  },
  'connection-corrupted': {
    userMessage: "The provider's response was damaged on the way",
    suggestion:
      'Part of the reply failed its encryption check, so it was discarded. This usually follows a network change, such as the computer waking from sleep or a VPN reconnecting, or software that inspects HTTPS traffic. Try again.',
    retryable: true,
  },
  'session-not-found': {
    userMessage: 'Session not found',
    suggestion: 'The session may have been deleted. Start a new session.',
    retryable: false,
  },
  'no-project': {
    userMessage: 'No project selected',
    suggestion: 'Select a project folder before starting Waggle mode.',
    retryable: false,
  },
  'persist-failed': {
    userMessage: "This response couldn't be saved",
    suggestion:
      'The reply finished but was not written to the session, so it will not be there after a reload. Open the logs for details.',
    retryable: true,
  },
  'context-overflow': {
    userMessage: 'Context window exceeded',
    suggestion: 'Start a new branch or switch to a model with a larger context window.',
    retryable: true,
  },
  'runtime-package-manager-unavailable': {
    userMessage: 'Runtime package manager unavailable',
    suggestion: 'OpenWaggle could not run npm while loading Pi extensions. Check the app logs.',
    retryable: false,
  },
  'pi-session-file-deleted': {
    userMessage: "This Session's Pi session file cannot be used",
    retryable: false,
    messageFrom: PI_SESSION_FILE_PROBLEM,
  },
  'worktree-preparation-mismatch': {
    userMessage: 'This worktree no longer matches its saved preparation',
    retryable: false,
    messageFrom: WORKTREE_PREPARATION_PROBLEM,
  },
  unknown: {
    userMessage: 'Something went wrong',
    retryable: true,
  },
}

/** Type guard for validating a string is a known AgentErrorCode. */
export function isAgentErrorCode(code: string): code is AgentErrorCode {
  return code in ERROR_CODE_META
}

function shownMessage(meta: ErrorCodeMeta, message: string) {
  const start = meta.messageFrom ? message.indexOf(meta.messageFrom) : -1
  return start < 0 ? meta.userMessage : message.slice(start)
}

/**
 * Build an `AgentErrorInfo` from a known error code and raw message.
 */
export function makeErrorInfo(code: AgentErrorCode, message: string) {
  const meta = ERROR_CODE_META[code]
  return {
    code,
    message,
    userMessage: shownMessage(meta, message),
    ...(meta.suggestion ? { suggestion: meta.suggestion } : {}),
    retryable: meta.retryable,
  }
}

function containsAny(message: string, patterns: readonly string[]) {
  return patterns.some((pattern) => message.includes(pattern))
}

/**
 * An HTTP status as a standalone token. A bare substring match classified
 * `connect ECONNREFUSED 127.0.0.1:5000` as a provider 500, and matched ports, ids, and counts
 * generally. A status must not be part of a longer number.
 */
function containsStatus(message: string, statuses: readonly string[]) {
  return statuses.some((status) => new RegExp(`(?<![\\d.])${status}(?!\\d)`).test(message))
}

function isInsufficientCreditsError(lower: string) {
  return (
    containsAny(lower, [
      'credit balance',
      'insufficient_quota',
      'insufficient credits',
      'exceeded your current quota',
      'quota exceeded',
      'resource_exhausted',
      'purchase credits',
      'spending limit',
      'out of credits',
      'requires more credits',
    ]) ||
    (lower.includes('payment required') && !lower.includes('subscription')) ||
    (lower.includes('billing') && !lower.includes('billing address'))
  )
}

function isAuthError(lower: string) {
  return (
    containsStatus(lower, ['401', '403']) ||
    containsAny(lower, [
      'unauthorized',
      'authentication',
      'api key',
      'invalid_api_key',
      'incorrect api key',
    ])
  )
}

const EXPIRED_CREDENTIAL_PATTERNS = [
  'session expired',
  'sign in again',
  // AWS SSO token provider: "Token is expired. To refresh this SSO session run 'aws sso login'..."
  'token is expired',
  'aws sso login',
  // AWS STS credentials past their expiry (`ExpiredTokenException`, HTTP 403).
  'expiredtoken',
  'security token included in the request is expired',
  'token has expired',
  'credentials have expired',
] as const

/**
 * Provider credentials that expired and must be renewed, such as an AWS SSO session behind
 * Amazon Bedrock (#357). Checked before the generic authentication rule, which an STS expiry's
 * HTTP 403 would otherwise match as an invalid API key.
 */
export function isExpiredCredentialMessage(message: string) {
  return containsAny(message.toLowerCase(), EXPIRED_CREDENTIAL_PATTERNS)
}

function isRuntimePackageManagerError(lower: string) {
  return containsAny(lower, ['failed to run npm', 'invalid npmcommand', 'npm root -g'])
}

function isRateLimitedError(lower: string) {
  return containsStatus(lower, ['429']) || containsAny(lower, ['rate limit', 'too many requests'])
}

function isProviderDownError(lower: string) {
  return (
    containsStatus(lower, ['500', '502', '503', '529']) ||
    containsAny(lower, [
      'overloaded',
      'internal server error',
      'service unavailable',
      'bad gateway',
    ])
  )
}

function isContextOverflowError(lower: string) {
  return (
    containsAny(lower, [
      'prompt is too long',
      'prompt_too_long',
      'maximum context length',
      'context_length_exceeded',
      'exceeds the maximum number of tokens',
      'exceeds the maximum token limit',
    ]) ||
    (lower.includes('too many tokens') && lower.includes('context') && !lower.includes('rate'))
  )
}

function isModelNotFoundError(lower: string) {
  return lower.includes('model') && (lower.includes('not found') || lower.includes('not exist'))
}

function isProviderUnavailableError(lower: string) {
  return (
    lower === 'terminated' ||
    containsAny(lower, ['econnrefused', 'enotfound', 'etimedout', 'fetch failed', 'network error'])
  )
}

const ERROR_CLASSIFICATION_RULES: readonly ErrorClassificationRule[] = [
  {
    // First: these messages name a path, which could read as any other error.
    code: 'worktree-preparation-mismatch',
    matches: isWorktreePreparationMessage,
  },
  {
    code: 'pi-session-file-deleted',
    matches: (lower) => lower.includes(PI_SESSION_FILE_PROBLEM.toLowerCase()),
  },
  {
    code: 'connection-corrupted',
    matches: isCorruptedConnectionError,
  },
  {
    code: 'insufficient-credits',
    matches: isInsufficientCreditsError,
  },
  {
    code: 'session-expired',
    matches: isExpiredCredentialMessage,
  },
  {
    code: 'api-key-invalid',
    matches: isAuthError,
  },
  {
    code: 'runtime-package-manager-unavailable',
    matches: isRuntimePackageManagerError,
  },
  {
    code: 'rate-limited',
    matches: isRateLimitedError,
  },
  {
    code: 'provider-down',
    matches: isProviderDownError,
  },
  {
    code: 'context-overflow',
    matches: isContextOverflowError,
  },
  {
    code: 'model-not-found',
    matches: isModelNotFoundError,
  },
  {
    code: 'provider-unavailable',
    matches: isProviderUnavailableError,
  },
]

function resolveErrorCode(lowerMessage: string) {
  return ERROR_CLASSIFICATION_RULES.find((rule) => rule.matches(lowerMessage))?.code ?? 'unknown'
}

/**
 * Classify an error message string into a structured `AgentErrorInfo`.
 * Pattern-matches against known error message patterns.
 * Falls back to `'unknown'` if no pattern matches.
 *
 * This is the single source of truth for string-based error classification,
 * shared across main process and renderer.
 */
export function classifyErrorMessage(message: string) {
  const extracted = extractInnerErrorMessage(message)
  const displayMessage = extracted?.message ?? message
  const classifyTarget = extracted?.classifyTarget ?? message
  return makeErrorInfo(resolveErrorCode(classifyTarget.toLowerCase()), displayMessage)
}
