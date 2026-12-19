import type { AgentErrorCode } from '../types/errors'
import { isCorruptedConnectionError } from './corrupted-connection-error'
import { extractInnerErrorMessage } from './error-message-extraction'
import { containsAny, containsStatus } from './error-text-match'
import { ERROR_CODE_META, type ErrorCodeMeta } from './error-code-meta'
import { PI_SESSION_FILE_PROBLEM } from './pi-session-file-messages'
import { providerLimitCode } from './provider-limit-classification'
import {
  SESSION_HOST_SEND_NOT_SENT_MESSAGE,
  SESSION_HOST_SEND_UNANSWERED_MESSAGE,
} from './session-host-unreachable'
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
 * The provider's own words, without the JSON body and status a provider SDK wraps them in. None
 * when all there is is the headline itself, as for a Run the Host settled as failed without the
 * provider's error reaching this window: the card would say it twice.
 */
function providerMessage(meta: ErrorCodeMeta, message: string) {
  if (!meta.showsProviderMessage) return undefined
  const text = (extractInnerErrorMessage(message)?.message ?? message).trim()
  return text === '' || text === meta.userMessage ? undefined : text
}

/**
 * Build an `AgentErrorInfo` from a known error code and raw message.
 */
export function makeErrorInfo(code: AgentErrorCode, message: string) {
  const meta = ERROR_CODE_META[code]
  const fromProvider = providerMessage(meta, message)
  return {
    code,
    message,
    userMessage: shownMessage(meta, message),
    ...(meta.suggestion ? { suggestion: meta.suggestion } : {}),
    ...(fromProvider === undefined ? {} : { providerMessage: fromProvider }),
    retryable: meta.retryable,
  }
}

/**
 * Advice to switch to an API key ("or use a Gemini API key", "use your own API key"). It names a
 * key without saying the one in use was refused, so it never decides the category (#633).
 */
const USE_AN_API_KEY_ADVICE = /\buse (?:an?|your(?: own)?) (?:[\w-]+ ){0,2}?api key\b/g

function isAuthError(message: string) {
  const lower = message.replace(USE_AN_API_KEY_ADVICE, '')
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

/** Pi's hint for a model the Google AI Ultra plan does not include, sent as a 429. */
function isModelNotOnPlanError(lower: string) {
  return /is not available on the .*\bplan\b/.test(lower)
}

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
    code: 'session-host-unanswered',
    matches: (lower) => lower.includes(SESSION_HOST_SEND_UNANSWERED_MESSAGE.toLowerCase()),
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
    // Before the limits: Pi's text for a model outside the Google AI Ultra plan rides on a 429.
    code: 'model-not-found',
    matches: isModelNotOnPlanError,
  },
  // Provider limits run before the credential rules: their text often says "use an API key
  // instead", which the authentication rule read as an invalid key (#633).
  {
    code: 'insufficient-credits',
    matches: (lower) => providerLimitCode(lower) === 'insufficient-credits',
  },
  {
    code: 'usage-limit-reached',
    matches: (lower) => providerLimitCode(lower) === 'usage-limit-reached',
  },
  {
    code: 'rate-limited',
    matches: (lower) => providerLimitCode(lower) === 'rate-limited',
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
