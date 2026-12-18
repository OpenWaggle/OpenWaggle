/**
 * What a usage-limit pause asks the person (ADR 0091): the limit a failed response names, the
 * models it offers, and the request docked above the composer.
 */
import { classifyErrorMessage } from '@shared/domain/error-classifier'
import {
  isUsageLimitPauseLimit,
  providerLimitResetAt,
  usageLimitHeadline,
  type UsageLimitPauseLimit,
  usageLimitModelChoices,
} from '@shared/domain/usage-limit-pause'
import type { AgentLoopConfirmInteraction } from '@shared/types/agent-loop-interaction'
import type { SessionId, SupportedModelId } from '@shared/types/brand'
import { parseModelRef } from '@shared/types/llm'
import type { AgentTransportEvent } from '@shared/types/stream'
import * as Effect from 'effect/Effect'
import type { UsageLimitPauseFailure } from '../ports/agent-kernel-usage-limit-pause'
import { ProviderService } from '../ports/provider-service'
import type { SessionSettingsRepositoryShape } from '../ports/session-settings-repository'
import { SettingsService } from '../services/settings-service'
import { loadProjectProviderRestriction } from './project-provider-restriction'

/** The longest a single timer waits; a longer wait for a reset (days) chains timers. */
const MAX_TIMER_MS = 2_147_483_647

export type UsageLimitPauseServices = SettingsService | ProviderService

export interface UsageLimitPauseInput {
  readonly sessionId: SessionId
  readonly runId: string
  readonly projectPath: string | null
  /** The model the Run started on, which its transport events name. */
  readonly runModel: SupportedModelId
  /** The Run's event stream, which records the request in the transcript. */
  readonly onEvent: (event: AgentTransportEvent) => void
  readonly signal: AbortSignal
  /** Where the picked model becomes the Session's, as `sessions:set-model` writes it. */
  readonly sessionSettings: SessionSettingsRepositoryShape
  readonly newInteractionId?: () => string
  readonly now?: () => number
  /** Resolves true once `ms` passed, false when `signal` aborted first. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<boolean>
}

export interface PausedLimit {
  readonly limit: UsageLimitPauseLimit
  readonly provider: string
  readonly model: string
  readonly resetsAt?: number
  readonly providerMessage?: string
}

/** A wait that a stopped Run ends early; chains timers past the longest one setTimeout takes. */
export function sleepUnlessAborted(ms: number, signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    if (signal.aborted) {
      resolve(false)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = () => {
      if (timer !== undefined) clearTimeout(timer)
      resolve(false)
    }
    const wait = (remaining: number) => {
      timer = setTimeout(
        () => {
          if (remaining > MAX_TIMER_MS) {
            wait(remaining - MAX_TIMER_MS)
            return
          }
          signal.removeEventListener('abort', onAbort)
          resolve(true)
        },
        Math.min(Math.max(0, remaining), MAX_TIMER_MS),
      )
    }
    signal.addEventListener('abort', onAbort, { once: true })
    wait(ms)
  })
}

/** The limit a failed response names, when it is one that pauses the Run. */
export function pausedLimitOf(failure: UsageLimitPauseFailure) {
  const classified = classifyErrorMessage(failure.errorMessage)
  if (!isUsageLimitPauseLimit(classified.code)) return null
  const provider = parseModelRef(failure.model.trim())?.provider
  if (provider === undefined) return null
  const text = classified.providerMessage ?? classified.message
  const resetsAt = providerLimitResetAt(text, failure.failedAt)
  return {
    limit: classified.code,
    provider,
    model: failure.model,
    ...(resetsAt === undefined ? {} : { resetsAt }),
    ...(classified.providerMessage === undefined
      ? {}
      : { providerMessage: classified.providerMessage }),
  } satisfies PausedLimit
}

/** The models the person may continue on, on the Host so every surface offers the same list. */
export function modelChoices(projectPath: string | null, limitedProvider: string) {
  return Effect.gen(function* () {
    const settings = yield* (yield* SettingsService).get()
    const providers = yield* (yield* ProviderService).getAll(projectPath)
    const available = new Set(
      providers.flatMap((provider) =>
        provider.models.filter((model) => model.available).map((model) => model.id),
      ),
    )
    // An unreadable project settings file fails closed, as it does for a new Session: no model.
    const restriction = projectPath
      ? yield* loadProjectProviderRestriction(settings, projectPath).pipe(
          Effect.map((resolved) => (provider: string) => resolved.allows(provider)),
          Effect.orElseSucceed(() => () => false),
        )
      : () => true
    return usageLimitModelChoices({
      enabledModels: settings.enabledModels,
      isAvailable: (modelRef) => available.has(modelRef),
      allowsProvider: restriction,
      limitedProvider,
    })
  })
}

export function providerDisplayName(projectPath: string | null, provider: string) {
  return Effect.gen(function* () {
    const capabilities = yield* (yield* ProviderService).get(provider, projectPath)
    return capabilities?.displayName ?? provider
  })
}

export function pauseInteraction(
  input: UsageLimitPauseInput,
  paused: PausedLimit,
  details: { readonly providerName: string; readonly choices: readonly string[] },
) {
  const headline = usageLimitHeadline({ limit: paused.limit, providerName: details.providerName })
  const interaction: AgentLoopConfirmInteraction = {
    interactionId: (input.newInteractionId ?? (() => crypto.randomUUID()))(),
    sessionId: input.sessionId,
    runId: input.runId,
    kind: 'confirm',
    source: 'pi-ui',
    createdAt: (input.now ?? Date.now)(),
    title: headline,
    // What a surface without the pause card shows: the command line, a notification, the transcript.
    message: `${paused.providerMessage ?? headline}\n\nPick another model to continue on, wait for the reset, or stop the Run.`,
    purpose: 'user-input',
    respondents: 'person',
    usageLimit: {
      limit: paused.limit,
      provider: paused.provider,
      providerName: details.providerName,
      model: paused.model,
      choices: [...details.choices],
      ...(paused.resetsAt === undefined ? {} : { resetsAt: paused.resetsAt }),
      ...(paused.providerMessage === undefined ? {} : { providerMessage: paused.providerMessage }),
    },
  }
  return interaction
}
