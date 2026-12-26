/**
 * The usage-limit pause (ADR 0092). A Run that a provider's usage limit or exhausted credits
 * stopped does not fail: it waits for the person, as a pending approval does, on a request docked
 * above the composer. The person picks a model to continue on (none is preselected or suggested,
 * and OpenWaggle never switches by itself), waits for the reset when the provider named one, or
 * stops the Run. Only a person answers it (`respondents: 'person'`), so a Worker's parent agent sees
 * the Worker waiting on the person and cannot answer for them. The paused Run keeps its run slot.
 *
 * Try again now (#735) retries the failed step on the same model. A provider usage limit whose reset
 * is still ahead carries `resumesAt`: at that time the Host settles the pause itself with Wait for
 * reset when the person's "Resume runs when a usage limit resets" switch is on then, their standing
 * answer, and leaves it open for them when it is off.
 */
import { classifyErrorMessage } from '@shared/domain/error-classifier'
import { RunId, SupportedModelId } from '@shared/types/brand'
import type { ThinkingLevel } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import type {
  AgentKernelUsageLimitPause,
  UsageLimitPauseDecision,
} from '../ports/agent-kernel-usage-limit-pause'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import { SettingsService } from '../services/settings-service'
import { userFacingErrorDetail } from '../utils/describe-error'
import { requestAgentLoopInteraction } from './agent-loop-interaction-broker'
import { forgetRefusedContinuation } from './pi-session-refused-continuations'
import { sessionModelSwitchRefusal } from './project-provider-restriction'
import {
  isUsageLimitPauseLimit,
  modelChoices,
  type PausedLimit,
  pausedLimitOf,
  pauseInteraction,
  providerDisplayName,
  type UsageLimitPauseInput,
  type UsageLimitPauseServices,
} from './usage-limit-pause-request'
import { createAutomaticResumes, sleepUnlessAborted } from './usage-limit-pause-resume'

const logger = createLogger('usage-limit-pause')

/**
 * Makes the picked model (and optional thinking level) the Session's, as `sessions:set-model` and
 * `sessions:set-thinking-level` do, from inside the paused Run (ADR 0074, ADR 0092, #443, #689):
 * refused when the project's restriction refuses the model now. Never changes Pi's global default
 * thinking level.
 */
function switchSessionSettings(
  input: UsageLimitPauseInput,
  model: string,
  thinkingLevel: ThinkingLevel | undefined,
) {
  return Effect.gen(function* () {
    const refusal = yield* sessionModelSwitchRefusal({
      model,
      projectPath: input.projectPath,
      settings: yield* (yield* SettingsService).get(),
    })
    if (refusal !== null) return refusal
    const forRun = RunId(input.runId)
    const change = yield* input.sessionSettings.setModel(input.sessionId, SupportedModelId(model), {
      forRun,
    })
    if (!change.changed) return `The Session's model could not change (${change.code}).`
    if (thinkingLevel !== undefined) {
      const thinkingChange = yield* input.sessionSettings.setThinkingLevel(
        input.sessionId,
        thinkingLevel,
        { forRun },
      )
      if (!thinkingChange.changed) {
        return `The Session's thinking level could not change (${thinkingChange.code}).`
      }
    }
    forgetRefusedContinuation(input.sessionId)
    publishSessionHostEvent({
      kind: 'session-list-changed',
      sessionId: input.sessionId,
      change: 'updated',
    })
    return null
  })
}

function emitWaitStart(
  input: UsageLimitPauseInput,
  wait: { readonly delayMs: number; readonly retriesAt: number },
  errorMessage: string,
) {
  input.onEvent({
    type: 'auto_retry_start',
    attempt: 1,
    maxAttempts: 1,
    delayMs: wait.delayMs,
    retriesAt: wait.retriesAt,
    errorMessage,
    timestamp: Date.now(),
    model: input.runModel,
  })
}

function emitWaitCancelled(input: UsageLimitPauseInput) {
  input.onEvent({
    type: 'auto_retry_end',
    success: false,
    attempt: 1,
    cancelled: true,
    timestamp: Date.now(),
    model: input.runModel,
  })
}

const CANCELLED: UsageLimitPauseDecision = { kind: 'cancelled' }
const STOP: UsageLimitPauseDecision = { kind: 'stop' }
const RETRY: UsageLimitPauseDecision = { kind: 'retry' }

/** The Run ends on the limit after all, as a failed Run's last attempt does. */
function endRunOnLimit(input: UsageLimitPauseInput, errorMessage: string) {
  const classified = classifyErrorMessage(errorMessage)
  input.onEvent({
    type: 'agent_end',
    runId: input.runId,
    reason: 'error',
    error: { message: userFacingErrorDetail(classified.message), code: classified.code },
    timestamp: Date.now(),
    model: input.runModel,
  })
}

export function createUsageLimitPause(input: UsageLimitPauseInput) {
  return Effect.gen(function* () {
    const services = yield* Effect.context<UsageLimitPauseServices>()
    const run = Effect.runPromiseWith(services)
    const sleep = input.sleep ?? sleepUnlessAborted
    const now = input.now ?? Date.now
    const resumes = createAutomaticResumes(input, run)
    let currentThinkingLevel: ThinkingLevel = input.thinkingLevel

    async function waitForReset(paused: PausedLimit, errorMessage: string) {
      const at = now()
      const delayMs = Math.max(0, (paused.resetsAt ?? at) - at)
      emitWaitStart(input, { delayMs, retriesAt: at + delayMs }, errorMessage)
      if (await sleep(delayMs, input.signal)) return RETRY
      emitWaitCancelled(input)
      return CANCELLED
    }

    async function ask(
      paused: PausedLimit,
      errorMessage: string,
      refusedPick?: string,
    ): Promise<UsageLimitPauseDecision> {
      const [providerName, { choices, choiceThinkingLevels }] = await run(
        Effect.all([
          providerDisplayName(input.projectPath, paused.provider),
          modelChoices(input.projectPath, paused.provider),
        ]),
      )
      // A card asking again says why the last pick was refused, above the provider's own message.
      const shown =
        refusedPick === undefined
          ? paused
          : {
              ...paused,
              providerMessage: [refusedPick, paused.providerMessage]
                .filter((text) => text !== undefined)
                .join('\n\n'),
            }
      const resumesAt = resumes.resumesAt(paused)
      const interaction = pauseInteraction(input, shown, {
        providerName,
        choices,
        thinkingLevel: currentThinkingLevel,
        choiceThinkingLevels,
        ...(resumesAt === undefined ? {} : { resumesAt }),
      })
      const settled = new AbortController()
      const endResumeWait = () => settled.abort()
      input.signal.addEventListener('abort', endResumeWait, { once: true })
      const deadlineDeferred =
        resumesAt === undefined
          ? undefined
          : resumes.arm(interaction.interactionId, resumesAt, settled.signal)
      const response = await requestAgentLoopInteraction({
        interaction,
        onEvent: input.onEvent,
        signal: input.signal,
        ...(deadlineDeferred === undefined ? {} : { deadlineDeferred }),
      }).finally(() => {
        input.signal.removeEventListener('abort', endResumeWait)
        settled.abort()
      })
      if (input.signal.aborted) return CANCELLED
      if (response.kind !== 'confirm' || !response.accepted) return STOP
      const choice = response.usageLimit
      if (choice === undefined) return STOP
      if (choice.choice === 'wait-for-reset') return waitForReset(paused, errorMessage)
      // Try again now (#735): the same step on the same model, nothing about the Session changes.
      if (choice.choice === 'try-again') return RETRY
      const refusal = await run(switchSessionSettings(input, choice.model, choice.thinkingLevel))
      if (refusal === null) {
        if (choice.thinkingLevel !== undefined) {
          currentThinkingLevel = choice.thinkingLevel
        }
        const decision: UsageLimitPauseDecision = {
          kind: 'continue',
          model: SupportedModelId(choice.model),
          ...(choice.thinkingLevel === undefined ? {} : { thinkingLevel: choice.thinkingLevel }),
        }
        return decision
      }
      // The pick was refused: the project's restriction narrowed meanwhile. The person picks again
      // from the models it still allows.
      logger.warn('A usage-limit pause refused the picked model', {
        sessionId: input.sessionId,
        runId: input.runId,
        refusal,
      })
      return ask(paused, errorMessage, refusal)
    }

    const pause: AgentKernelUsageLimitPause = {
      pauses: (errorMessage) =>
        !input.signal.aborted && isUsageLimitPauseLimit(classifyErrorMessage(errorMessage).code),
      decide: async (failure) => {
        const paused = pausedLimitOf(failure)
        if (paused === null) return STOP
        try {
          return await ask(paused, failure.errorMessage)
        } catch (error) {
          // The Run's deadline for answers passed (the broker settled the card), or a read failed.
          logger.warn('A usage-limit pause ended without a decision', {
            sessionId: input.sessionId,
            runId: input.runId,
            error: error instanceof Error ? error.message : String(error),
          })
          return input.signal.aborted ? CANCELLED : STOP
        }
      },
      endRun: (errorMessage) => endRunOnLimit(input, errorMessage),
    }
    return pause
  })
}
