import type { AgentErrorCode } from '../types/errors'
import { isCorruptedConnectionError } from './corrupted-connection-error'
import { extractInnerErrorMessage } from './error-message-extraction'
import { ERROR_CODE_META, type ErrorCodeMeta } from './error-code-meta'
import { PI_SESSION_FILE_PROBLEM } from './pi-session-file-messages'
import { SESSION_HOST_SEND_NOT_SENT_MESSAGE } from './session-host-unreachable'
import { WORKSPACE_SETUP_WHERE } from './workspace-setup-messages'
import { isWorktreePreparationMessage } from './worktree-preparation-messages'

interface ErrorClassificationRule {
  readonly code: AgentErrorCode
  readonly matches: (lowerMessage: string) => boolean
}

/** Type guard for validating a string is a known AgentErrorCode. */
export function isAgentErrorCode(code: string): code is AgentErrorCode {
  return Object.hasOwn(ERROR_CODE_META, code)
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

/** OpenAI's codes for a model the account cannot use, such as Sign in with ChatGPT (#584). */
const MODEL_NOT_FOUND_CODES = ['model_not_found', 'model_not_in_accessible_catalog'] as const
/**
 * The model itself is refused: "The 'gpt-4o-mini' model is not supported when using Codex with a
 * ChatGPT account." or "The model gpt-5.1 is not supported". At most a model id stands between
 * "model" and "is not supported", so a refused parameter ("the model's temperature is not
 * supported") stays unknown.
 */
const MODEL_NOT_SUPPORTED = /\bmodel(?:\s+['"`]?[\w./:@-]+['"`]?)?\s+is not supported\b/

function isModelNotFoundError(lower: string) {
  return (
    containsAny(lower, MODEL_NOT_FOUND_CODES) ||
    MODEL_NOT_SUPPORTED.test(lower) ||
    (lower.includes('model') && (lower.includes('not found') || lower.includes('not exist')))
  )
}

/**
 * A connection the provider cut or stopped answering on after the request went out: undici's
 * `terminated` (often `terminated: read ECONNRESET`), socket resets, SDK request timeouts, and a
 * stream that ended early. A bare `ETIMEDOUT` counts here too, as a read timeout; `connect
 * ETIMEDOUT` never sent the request, so it is `provider-unavailable`.
 */
function isConnectionResetError(lower: string) {
  if (lower.includes('connect etimedout')) return false
  return (
    lower === 'terminated' ||
    lower.startsWith('terminated:') ||
    containsAny(lower, [
      'econnreset',
      'econnaborted',
      'epipe',
      'etimedout',
      'socket hang up',
      'socket connection was closed',
      'other side closed',
      'connection reset',
      'request timed out',
      'stream ended before message_stop',
    ])
  )
}

/** A provider that could not be reached at all: refused, unknown host, or no network. */
function isProviderUnavailableError(lower: string) {
  return containsAny(lower, [
    'econnrefused',
    'enotfound',
    'connect etimedout',
    'fetch failed',
    'network error',
  ])
}

const ERROR_CLASSIFICATION_RULES: readonly ErrorClassificationRule[] = [
  {
    // First: these messages name a path, which could read as any other error.
    code: 'worktree-preparation-mismatch',
    matches: isWorktreePreparationMessage,
  },
  {
    // A setup that blocks the run says what it needs, in Workspace setup's own words.
    code: 'workspace-setup-blocked',
    matches: (lower) => lower.includes(WORKSPACE_SETUP_WHERE.toLowerCase()),
  },
  {
    // Before the provider rules: a window's own wording, never a provider's.
    code: 'session-host-not-reached',
    matches: (lower) => lower.includes(SESSION_HOST_SEND_NOT_SENT_MESSAGE.toLowerCase()),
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
    // Before provider-unavailable: `fetch failed: read ECONNRESET` reached the provider.
    code: 'connection-reset',
    matches: isConnectionResetError,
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
