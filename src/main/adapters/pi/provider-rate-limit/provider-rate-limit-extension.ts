import { type AssistantMessage, isRetryableAssistantError } from '@earendil-works/pi-ai'
import type {
  ExtensionContext,
  ExtensionFactory,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import { TIME_UNIT } from '@shared/constants/time'
import type { AgentTransportEvent } from '@shared/types/stream'
import {
  type ProviderBackoffs,
  type ProviderBackoffWait,
  providerBackoffs,
  providerConnectionKey,
} from './provider-backoff'
import {
  type AnthropicResponseUsage,
  anthropicResponseUsage,
} from '../provider-usage/anthropic-usage'
import { PROVIDER_RATE_LIMIT_WAIT_CAP_MS, providerRateLimitWaitMs } from './rate-limit-headers'

const TOO_MANY_REQUESTS = 429
const MS_PER_MINUTE = TIME_UNIT.SECONDS_PER_MINUTE * TIME_UNIT.MILLISECONDS_PER_SECOND
const MS_PER_HOUR = TIME_UNIT.MINUTES_PER_HOUR * MS_PER_MINUTE
/** Up to this wait, the reset reads in minutes; beyond it, in hours. */
const RESET_IN_MINUTES_UP_TO_MS = 2 * MS_PER_HOUR

type RetrySettings = ReturnType<SettingsManager['getRetrySettings']>

/** The part of Pi's SettingsManager a Run's retry delay is set through. */
export type RunRetrySettings = Pick<SettingsManager, 'getRetrySettings' | 'applyOverrides'>

interface ProviderRateLimitResponse {
  /** The provider's wait, when its headers named one. */
  readonly waitMs?: number
  readonly receivedAt: number
}

function waitText(waitMs: number) {
  return waitMs <= RESET_IN_MINUTES_UP_TO_MS
    ? `~${String(Math.ceil(waitMs / MS_PER_MINUTE))} min`
    : `~${String(Math.ceil(waitMs / MS_PER_HOUR))} h`
}

function defaultResetTime(at: number) {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

/**
 * What a Run that ends on a wait over the cap adds to its error, so the person knows when. With
 * Pi's retry turned off, nothing would have retried a shorter wait either, so the cap goes unsaid.
 */
export function rateLimitResetSentence(input: {
  readonly providerName: string
  readonly waitMs: number
  readonly resetTime: string
  readonly retryEnabled: boolean
}) {
  const tryAgain = `Rate limited by ${input.providerName}: try again in ${waitText(input.waitMs)} (at ${input.resetTime}).`
  if (!input.retryEnabled) return tryAgain
  const cap = waitText(PROVIDER_RATE_LIMIT_WAIT_CAP_MS)
  return `${tryAgain} OpenWaggle retries a rate limit only when the provider's wait is ${cap} or less.`
}

export interface RunProviderRateLimitsInput {
  readonly onEvent: (event: AgentTransportEvent) => void
  /** The Run's model, as its transport events name it. */
  readonly model?: string
  readonly backoffs?: ProviderBackoffs
  /** Where a reply's usage headers go for the Session Summary's Usage section (ADR 0091). */
  readonly responseUsage?: Pick<AnthropicResponseUsage, 'note'>
  readonly now?: () => number
  readonly formatResetTime?: (at: number) => string
}

/**
 * The Run's Pi retry settings, changed for one retry and put back at the next request. Pi reads
 * `getRetrySettings()` again in `_willRetryAfterAgentEnd` and `_prepareRetry`, and each Run has
 * its own SettingsManager, so an override here is that Run's next retry only.
 */
function createRunRetrySettings() {
  let settingsOf: (() => RunRetrySettings) | undefined
  /** The Run's retry settings before this changed them, read the first time they are needed. */
  let configured: RetrySettings | undefined
  let overridden = false

  function defaults() {
    configured ??= settingsOf?.().getRetrySettings()
    return configured
  }

  return {
    attach: (runSettings: () => RunRetrySettings) => {
      settingsOf = runSettings
    },
    defaults,
    override(retry: Partial<RetrySettings>) {
      if (!settingsOf || !defaults()) return
      settingsOf().applyOverrides({ retry })
      overridden = true
    },
    restore() {
      if (!settingsOf || !configured || !overridden) return
      settingsOf().applyOverrides({ retry: configured })
      overridden = false
    },
  }
}

/** The status row of a request held for another Run's rate limit: `auto_retry_*` at attempt 0. */
function createHeldRequestEvents(
  input: RunProviderRateLimitsInput,
  now: () => number,
  maxAttempts: () => number,
) {
  const model = input.model ? { model: input.model } : {}
  return {
    start: (wait: ProviderBackoffWait) => {
      input.onEvent({
        type: 'auto_retry_start',
        attempt: 0,
        maxAttempts: maxAttempts(),
        delayMs: wait.remainingMs,
        errorMessage: `Rate limited by ${wait.providerName}: another Run on this connection was asked to wait.`,
        rateLimitedBy: wait.providerName,
        timestamp: now(),
        ...model,
      })
    },
    end: (cancelled: boolean) => {
      input.onEvent({
        type: 'auto_retry_end',
        success: !cancelled,
        attempt: 0,
        ...(cancelled ? { cancelled: true } : {}),
        timestamp: now(),
        ...model,
      })
    },
  }
}

function withResetSentence(message: AssistantMessage, sentence: string) {
  const errorMessage = message.errorMessage ? `${message.errorMessage}\n${sentence}` : sentence
  return { message: { ...message, errorMessage } }
}

/**
 * Honours a provider's rate-limit wait for one Run (#511). Pi's own retry waits a fixed 2, 4,
 * 8 s and ignores `Retry-After`, and Pi sends a response's status and headers only to
 * extensions (`after_provider_response`), so this Run-scoped extension reads the wait there and
 * sets it as Pi's next retry delay through the Run's own settings, or stops Pi retrying when the
 * wait is over the cap. It records the wait for the provider connection, and holds every request
 * of the Run until a wait another Run recorded is over. Pi still decides what it retries: a usage
 * limit, credits or an auth error it does not retry is left alone.
 */
export function createRunProviderRateLimits(input: RunProviderRateLimitsInput) {
  const backoffs = input.backoffs ?? providerBackoffs
  const responseUsage = input.responseUsage ?? anthropicResponseUsage
  const now = input.now ?? Date.now
  const formatResetTime = input.formatResetTime ?? defaultResetTime
  const retrySettings = createRunRetrySettings()
  const heldRequest = createHeldRequestEvents(
    input,
    now,
    () => retrySettings.defaults()?.maxRetries ?? 0,
  )
  let lastResponse: ProviderRateLimitResponse | undefined
  let retryRateLimitedBy: string | undefined
  /** A shown hold ended and its request went out; Pi ends a retry with the reply, so this does. */
  let holdEndPending = false

  /** A failed reply Pi will retry, after a 429: wait as the provider asked, or stop. */
  function onRateLimitedReply(
    message: AssistantMessage,
    response: ProviderRateLimitResponse,
    ctx: ExtensionContext,
  ) {
    const model = ctx.model
    const providerName = model
      ? ctx.modelRegistry.getProviderDisplayName(model.provider)
      : message.provider
    retryRateLimitedBy = providerName
    if (response.waitMs === undefined) return undefined
    const waitMs = Math.max(0, response.waitMs - (now() - response.receivedAt))
    if (waitMs > PROVIDER_RATE_LIMIT_WAIT_CAP_MS) {
      const retryEnabled = retrySettings.defaults()?.enabled ?? true
      retrySettings.override({ maxRetries: 0 })
      const resetTime = formatResetTime(now() + waitMs)
      return withResetSentence(
        message,
        rateLimitResetSentence({ providerName, waitMs, resetTime, retryEnabled }),
      )
    }
    if (model) backoffs.note(providerConnectionKey(model), waitMs, providerName)
    // Pi's first retry already waits `baseDelayMs`, and later ones longer.
    const defaults = retrySettings.defaults()
    if (defaults && waitMs > defaults.baseDelayMs) {
      retrySettings.override({ baseDelayMs: waitMs, maxAgentDelayMs: waitMs })
    }
    return undefined
  }

  const factory: ExtensionFactory = (pi) => {
    pi.on('after_provider_response', (event, ctx) => {
      // An Anthropic API key's limits are only in its replies' headers (#511).
      if (ctx.model) responseUsage.note(ctx.model.provider, event.headers, now())
      const waitMs = providerRateLimitWaitMs({ ...event, now: now() })
      lastResponse =
        event.status === TOO_MANY_REQUESTS
          ? { ...(waitMs === undefined ? {} : { waitMs }), receivedAt: now() }
          : undefined
    })

    pi.on('message_end', (event, ctx) => {
      const message = event.message
      if (message.role !== 'assistant') return undefined
      if (holdEndPending) heldRequest.end(false)
      holdEndPending = false
      const response = lastResponse
      lastResponse = undefined
      if (!response || message.stopReason !== 'error') return undefined
      // Usage limits, credits and auth errors: Pi does not retry them, and neither does this.
      if (!isRetryableAssistantError(message)) return undefined
      return onRateLimitedReply(message, response, ctx)
    })

    pi.on('before_provider_request', async (_event, ctx) => {
      retrySettings.restore()
      retryRateLimitedBy = undefined
      const { model, signal } = ctx
      // Only an agent turn has a signal: a request without one, such as Pi's native compaction,
      // is not held, since Stop could not end the hold.
      if (!model || !signal) return undefined
      const key = providerConnectionKey(model)
      const shown = await backoffs.wait(key, { signal, onWait: heldRequest.start })
      if (shown && signal.aborted) heldRequest.end(true)
      holdEndPending = shown && !signal.aborted
      return undefined
    })
  }

  return {
    extension: factory,
    /** Gives the extension the Run's Pi settings, once its session exists; read when needed. */
    attach: retrySettings.attach,
    /** The provider whose rate limit Pi's pending retry waits for, if it is one. */
    retryRateLimitedBy: () => retryRateLimitedBy,
  }
}

export type RunProviderRateLimits = ReturnType<typeof createRunProviderRateLimits>
