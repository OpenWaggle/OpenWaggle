/**
 * What a usage-limit pause asks the person (ADR 0092, CONTEXT.md: Usage-limit pause): which limits
 * pause a Run, the limit a failed response names and when it resets, the models it offers, the
 * request docked above the composer, and which answers it takes.
 */
import { classifyErrorMessage } from '@shared/domain/error-classifier'
import type {
  AgentLoopConfirmInteraction,
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import type { SessionId, SupportedModelId } from '@shared/types/brand'
import { parseModelRef } from '@shared/types/llm'
import type { AgentErrorCode } from '@shared/types/errors'
import type { ThinkingLevel } from '@shared/types/settings'
import type { AgentTransportEvent } from '@shared/types/stream'
import { usageLimitHeadline } from '@shared/utils/desktop-notification-copy'
import * as Effect from 'effect/Effect'
import type { UsageLimitPauseFailure } from '../ports/agent-kernel-usage-limit-pause'
import { ProviderService } from '../ports/provider-service'
import type { SessionSettingsRepositoryShape } from '../ports/session-settings-repository'
import { SettingsService } from '../services/settings-service'
import { loadProjectProviderRestriction } from './project-provider-restriction'

/** The limits that pause a Run. A rate limit is retried by Pi and never pauses. */
export const USAGE_LIMIT_PAUSE_LIMITS = ['usage-limit-reached', 'insufficient-credits'] as const

export type UsageLimitPauseLimit = (typeof USAGE_LIMIT_PAUSE_LIMITS)[number]

export function isUsageLimitPauseLimit(code: AgentErrorCode): code is UsageLimitPauseLimit {
  return code === 'usage-limit-reached' || code === 'insufficient-credits'
}

const SECOND_MS = 1_000
const MINUTE_MS = 60 * SECOND_MS
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

const UNIT_MS: readonly (readonly [RegExp, number])[] = [
  [/^d(?:ays?)?$/, DAY_MS],
  [/^h(?:rs?|ours?)?$/, HOUR_MS],
  [/^m(?:ins?|inutes?)?$/, MINUTE_MS],
  [/^s(?:ecs?|econds?)?$/, SECOND_MS],
]

/** One `<number> <unit>` part of a duration: `33 min`, `3d`, `2 hours`. */
const DURATION_PART = /(\d+(?:\.\d+)?)\s*([a-z]+)/g

/**
 * Where a provider names a relative reset: Codex's "Try again in ~33 min.", Google AI Ultra's
 * "(resets in 3d 2h)". The duration runs to the first character that is no part of one.
 */
const RESET_PHRASE =
  /(?:try again|resets?|retry)\s+in\s+~?\s*((?:\d+(?:\.\d+)?\s*[a-z]+[\s,]*(?:and\s+)?)+)/

function unitMs(unit: string) {
  return UNIT_MS.find(([pattern]) => pattern.test(unit))?.[1]
}

function durationMs(text: string) {
  let total = 0
  for (const [, amount, unit] of text.matchAll(DURATION_PART)) {
    const scale = unit === undefined ? undefined : unitMs(unit)
    if (scale === undefined || amount === undefined) return undefined
    total += Number(amount) * scale
  }
  return total > 0 ? total : undefined
}

/**
 * When the provider says its limit resets, as epoch milliseconds counted from `at` (when the error
 * arrived), or undefined when its text names no reset time OpenWaggle can read. Only a relative
 * time counts: "It resets on Monday" names no hour, so the pause then offers no Wait for reset.
 */
export function providerLimitResetAt(text: string, at: number) {
  const phrase = RESET_PHRASE.exec(text.toLowerCase())?.[1]
  if (phrase === undefined) return undefined
  const ms = durationMs(phrase)
  return ms === undefined ? undefined : at + ms
}

/**
 * The models the person may pick to continue a paused Run on: their enabled models that Pi reports
 * available, of a provider the Session's project allows (ADR 0071), and never one of the provider
 * whose limit paused it. In the person's own order; nothing is preselected or suggested.
 */
export function usageLimitModelChoices(input: {
  readonly enabledModels: readonly string[]
  readonly isAvailable: (modelRef: string) => boolean
  readonly allowsProvider: (provider: string) => boolean
  readonly limitedProvider: string
}) {
  const choices = new Set<string>()
  for (const entry of input.enabledModels) {
    const modelRef = entry.trim()
    const provider = parseModelRef(modelRef)?.provider
    if (
      provider === undefined ||
      provider === input.limitedProvider ||
      choices.has(modelRef) ||
      !input.allowsProvider(provider) ||
      !input.isAvailable(modelRef)
    ) {
      continue
    }
    choices.add(modelRef)
  }
  return [...choices]
}

/** The longest a single timer waits; a longer wait for a reset (days) chains timers. */
const MAX_TIMER_MS = 2_147_483_647

export type UsageLimitPauseServices = SettingsService | ProviderService

export interface UsageLimitPauseInput {
  readonly sessionId: SessionId
  readonly runId: string
  readonly projectPath: string | null
  /** The model the Run started on, which its transport events name. */
  readonly runModel: SupportedModelId
  /** The Run's effective thinking level when it started, preselected on the pause card (#689). */
  readonly thinkingLevel: ThinkingLevel
  /** The Run's event stream, which records the request in the transcript. */
  readonly onEvent: (event: AgentTransportEvent) => void
  readonly signal: AbortSignal
  /** Where the picked model and thinking level become the Session's, as Settings writes them. */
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
    const availableThinkingLevelsByModel = new Map<string, readonly ThinkingLevel[]>()
    for (const provider of providers) {
      for (const model of provider.models) {
        if (model.available) {
          availableThinkingLevelsByModel.set(model.id, model.availableThinkingLevels)
        }
      }
    }
    // An unreadable project settings file fails closed, as it does for a new Session: no model.
    const restriction = projectPath
      ? yield* loadProjectProviderRestriction(settings, projectPath).pipe(
          Effect.map((resolved) => (provider: string) => resolved.allows(provider)),
          Effect.orElseSucceed(() => () => false),
        )
      : () => true
    const choices = usageLimitModelChoices({
      enabledModels: settings.enabledModels,
      isAvailable: (modelRef) => availableThinkingLevelsByModel.has(modelRef),
      allowsProvider: restriction,
      limitedProvider,
    })
    const choiceThinkingLevels: Record<string, readonly ThinkingLevel[]> = {}
    for (const modelRef of choices) {
      const levels = availableThinkingLevelsByModel.get(modelRef)
      if (levels !== undefined && levels.length > 0) {
        choiceThinkingLevels[modelRef] = [...levels]
      }
    }
    return { choices, choiceThinkingLevels }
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
  details: {
    readonly providerName: string
    readonly choices: readonly string[]
    readonly thinkingLevel: ThinkingLevel
    readonly choiceThinkingLevels: Readonly<Record<string, readonly ThinkingLevel[]>>
  },
) {
  const headline = usageLimitHeadline({ limit: paused.limit, providerName: details.providerName })
  const choiceThinkingLevelsEntries = Object.entries(details.choiceThinkingLevels)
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
      thinkingLevel: details.thinkingLevel,
      ...(choiceThinkingLevelsEntries.length === 0
        ? {}
        : {
            choiceThinkingLevels: Object.fromEntries(
              choiceThinkingLevelsEntries.map(([model, levels]) => [model, [...levels]]),
            ),
          }),
      ...(paused.resetsAt === undefined ? {} : { resetsAt: paused.resetsAt }),
      ...(paused.providerMessage === undefined ? {} : { providerMessage: paused.providerMessage }),
    },
  }
  return interaction
}

/**
 * Why an answer to a usage-limit pause is refused (ADR 0092), or undefined when it may settle it.
 * A usage-limit choice answers only a usage-limit pause; Continue names one of the models the
 * pause offered and a thinking level that model supports, and Wait for reset needs a reset time.
 * An accepted answer with no choice is refused, so nothing continues on a model the person did not
 * pick.
 */
export function usageLimitAnswerRefusal(input: {
  readonly interaction: Exclude<AgentLoopInteraction, { readonly kind: 'notify' }>
  readonly response: AgentLoopInteractionResponse
}) {
  if (input.response.kind !== 'confirm') return undefined
  const choice = input.response.usageLimit
  const pause = input.interaction.kind === 'confirm' ? input.interaction.usageLimit : undefined
  if (pause === undefined) {
    return choice === undefined ? undefined : 'Only a usage-limit pause takes a usage-limit choice.'
  }
  if (!input.response.accepted) {
    return choice === undefined ? undefined : 'Stop carries no usage-limit choice.'
  }
  if (choice === undefined) return 'Pick a model to continue on, wait for the reset, or stop.'
  if (choice.choice === 'wait-for-reset') {
    return pause.resetsAt === undefined
      ? 'The provider gave no reset time to wait for; pick a model or stop.'
      : undefined
  }
  if (!pause.choices.includes(choice.model)) {
    return 'The picked model is not one this pause offers.'
  }
  if (choice.thinkingLevel !== undefined) {
    const supportedLevels = pause.choiceThinkingLevels?.[choice.model]
    if (supportedLevels !== undefined && !supportedLevels.includes(choice.thinkingLevel)) {
      return 'The picked thinking level is not supported by the chosen model.'
    }
  }
  return undefined
}
