import { type AssistantMessage, isRetryableAssistantError } from '@earendil-works/pi-ai'
import type {
  ExtensionContext,
  ExtensionFactory,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import type { AgentTransportEvent } from '@shared/types/stream'
import { formatUsageLimitReset } from '@shared/utils/desktop-notification-copy'
import { createLogger } from '../../../logger'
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
import { withProviderWaitSentence } from './provider-wait-sentence'
import {
  PROVIDER_RATE_LIMIT_WAIT_CAP_MS,
  providerRateLimitWaitMs,
  rateLimitResponseLogData,
} from './rate-limit-headers'

const TOO_MANY_REQUESTS = 429

const logger = createLogger('provider-rate-limit')

type RetrySettings = ReturnType<SettingsManager['getRetrySettings']>

/** The part of Pi's SettingsManager a Run's retry delay is set through. */
export type RunRetrySettings = Pick<SettingsManager, 'getRetrySettings' | 'applyOverrides'>

interface ProviderRateLimitResponse {
  /** The provider's wait, when its headers named one. */
  readonly waitMs?: number
  readonly receivedAt: number
}

/** The fields of a failed reply that identify it after Pi stored it. */
type FailedReplyIdentity = Pick<AssistantMessage, 'timestamp' | 'errorMessage'>

function failedReplyKey(reply: FailedReplyIdentity) {
  return `${String(reply.timestamp)}\n${reply.errorMessage ?? ''}`
}

/**
 * The exact resets the provider's headers named for this Run's failed replies, by reply, so the
 * usage-limit pause reads the reset of the very reply it pauses on and not the rounded one in its
 * words (#735). Only a reply whose wait was over the cap has one; a Run has few of them.
 */
function createFailedReplyResets() {
  const resets = new Map<string, number>()
  return {
    note: (reply: FailedReplyIdentity, resetsAt: number) => {
      resets.set(failedReplyKey(reply), resetsAt)
    },
    of: (reply: FailedReplyIdentity) => resets.get(failedReplyKey(reply)),
  }
}

export interface RunProviderRateLimitsInput {
  readonly onEvent: (event: AgentTransportEvent) => void
  /** The Run's model, as its transport events name it. */
  readonly model?: string
  readonly backoffs?: ProviderBackoffs
  /** Where a reply's usage headers go for the Session Summary's Usage section (ADR 0091). */
  readonly responseUsage?: Pick<AnthropicResponseUsage, 'note'>
  readonly now?: () => number
  /** The reset as the person reads it in the error; `formatUsageLimitReset` by default. */
  readonly formatResetTime?: (at: number, now: number) => string
  /** Where a 429's rate-limit headers are logged; the Host log by default. */
  readonly logger?: { readonly warn: (message: string, data?: object) => void }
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

/**
 * Honours a provider's rate-limit wait for one Run (#511). Pi's own retry waits a fixed 2, 4,
 * 8 s and ignores `Retry-After`, and Pi sends a response's status and headers only to
 * extensions (`after_provider_response`), so this Run-scoped extension reads the wait there and
 * sets it as Pi's next retry delay through the Run's own settings, or stops Pi retrying when the
 * wait is over the cap. It records the wait for the provider connection, and holds every request
 * of the Run until a wait another Run recorded is over. Pi still decides what it retries: a usage
 * limit, credits or an auth error it does not retry is left alone.
 *
 * A wait over the cap is a Provider usage limit (#735): the reply's error says so, and the exact
 * reset its headers named is kept for that reply (`resetsAtOf`), for the Run's usage-limit pause.
 * Every 429 logs its rate-limit headers, so a report shows where a wait came from.
 */
export function createRunProviderRateLimits(input: RunProviderRateLimitsInput) {
  const backoffs = input.backoffs ?? providerBackoffs
  const responseUsage = input.responseUsage ?? anthropicResponseUsage
  const now = input.now ?? Date.now
  const formatResetTime = input.formatResetTime ?? formatUsageLimitReset
  const log = input.logger ?? logger
  const failedReplyResets = createFailedReplyResets()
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
      // Not shared: other Runs get the provider's own answer instead of being held for hours.
      retrySettings.override({ maxRetries: 0 })
      // The header's own reset, not one counted from now: the pause shows it to the minute.
      const resetsAt = response.receivedAt + response.waitMs
      const errorMessage = withProviderWaitSentence({
        errorMessage: message.errorMessage ?? '',
        providerName,
        waitMs,
        resetTime: formatResetTime(resetsAt, now()),
      })
      const failed = { ...message, errorMessage }
      failedReplyResets.note(failed, resetsAt)
      return { message: failed }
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
      if (event.status === TOO_MANY_REQUESTS) {
        log.warn(
          'Provider answered 429 Too Many Requests',
          rateLimitResponseLogData({
            provider: ctx.model?.provider ?? 'unknown',
            model: ctx.model?.id ?? 'unknown',
            headers: event.headers,
          }),
        )
      }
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
      // Usage limits, credits and auth errors: Pi does not retry them, and neither does this. The
      // pause still gets the reset their headers named.
      if (!isRetryableAssistantError(message)) {
        if ((response.waitMs ?? 0) > PROVIDER_RATE_LIMIT_WAIT_CAP_MS) {
          failedReplyResets.note(message, response.receivedAt + (response.waitMs ?? 0))
        }
        return undefined
      }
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
    /**
     * The exact reset the provider's headers named for this failed reply of the Run, in epoch
     * milliseconds, when its wait was over the cap; read by the Run's usage-limit pause.
     */
    resetsAtOf: failedReplyResets.of,
  }
}

export type RunProviderRateLimits = ReturnType<typeof createRunProviderRateLimits>
