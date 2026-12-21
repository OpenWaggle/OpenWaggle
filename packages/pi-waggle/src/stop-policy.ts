import type { AgentEndEvent } from '@earendil-works/pi-coding-agent'
import type { WaggleConfig, WaggleConsensusCheckResult } from '@openwaggle/waggle-core'
import {
  checkConsensus,
  createWaggleAgreementState,
  decideNextWaggleTurn,
  recordWaggleAgreementTurn,
  type WaggleAgreementState,
} from '@openwaggle/waggle-core'
import {
  agreementCall,
  isAssistantMessage,
  isToolResultMessage,
  madeProjectChanges,
  type PiAssistantMessage,
  toolAgreementResult,
} from './turn-agreement.js'

const MAX_PREVIEWED_TOOL_NAMES = 3
const MAX_RECOVERABLE_ERROR_TURNS = 2

interface UnresolvedToolCall {
  readonly id: string
  readonly name: string
}

export interface PiWaggleTurnSummary {
  readonly responseText: string
  readonly hasToolCalls: boolean
  readonly unresolvedToolCalls: readonly UnresolvedToolCall[]
  readonly aborted: boolean
  readonly terminalError?: string
  /**
   * Whether the turn's error can recover on a later turn. False for an error that would fail
   * every turn, such as a rejected sign-in or a missing model; absent means recoverable.
   */
  readonly terminalErrorRecoverable?: boolean
  /** The agent called `waggle_agree` (and it succeeded) this turn. */
  readonly calledAgree: boolean
  /** The reason the agent gave `waggle_agree`, when it gave one. */
  readonly agreeReason?: string
  /** The turn called a tool that writes to the project (`edit`, `write`). */
  readonly madeChanges: boolean
}

export interface PiWaggleTurnSummaryOptions {
  /**
   * Classifies a turn's final error. A host decides with its provider's error rules, such as
   * Pi's retryable-error check; without it every error counts as recoverable.
   */
  readonly isRecoverableError?: (message: PiAssistantMessage) => boolean
}

export interface PiWaggleStopPolicyState {
  readonly consecutiveErrorTurns: number
  readonly successfulTurnCount: number
  readonly lastAssistantTexts: readonly [string, string]
  /** Which agents' `waggle_agree` calls still stand (see `recordWaggleAgreementTurn`). */
  readonly agreement: WaggleAgreementState
}

export interface PiWaggleStopPolicyDecision {
  readonly continue: boolean
  readonly state: PiWaggleStopPolicyState
  readonly turnSucceeded: boolean
  readonly consensus?: WaggleConsensusCheckResult
  readonly stop?: {
    readonly classification: 'complete' | 'stopped'
    readonly reason: string
  }
}

function assistantText(message: PiAssistantMessage) {
  const parts = message.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
  return parts.join('\n').trim()
}

function summarizeToolNames(unresolvedToolCalls: readonly UnresolvedToolCall[]) {
  const unresolvedToolNames = unresolvedToolCalls
    .slice(0, MAX_PREVIEWED_TOOL_NAMES)
    .map((toolCall) => toolCall.name)
    .join(', ')
  const moreToolsCount = unresolvedToolCalls.length - MAX_PREVIEWED_TOOL_NAMES
  return moreToolsCount > 0
    ? `${unresolvedToolNames} (+${String(moreToolsCount)} more)`
    : unresolvedToolNames
}

function unresolvedToolCalls(messages: readonly AgentEndEvent['messages'][number][]) {
  const unresolvedById = new Map<string, { readonly name: string }>()

  for (const message of messages) {
    if (!isAssistantMessage(message)) {
      continue
    }

    for (const part of message.content) {
      if (part.type === 'toolCall') {
        unresolvedById.set(part.id, { name: part.name })
      }
    }
  }

  for (const message of messages) {
    if (!isToolResultMessage(message)) {
      continue
    }
    unresolvedById.delete(message.toolCallId)
  }

  return [...unresolvedById.entries()].map(([id, data]) => ({ id, ...data }))
}

function assistantTurnWasAborted(assistantMessages: readonly PiAssistantMessage[]) {
  return assistantMessages.some((message) => message.stopReason === 'aborted')
}

function terminalErrorAssistantMessage(assistantMessages: readonly PiAssistantMessage[]) {
  for (let index = assistantMessages.length - 1; index >= 0; index -= 1) {
    const message = assistantMessages[index]
    if (message?.stopReason === 'error') return message
  }
  return undefined
}

export function createPiWaggleStopPolicyState() {
  const state: PiWaggleStopPolicyState = {
    consecutiveErrorTurns: 0,
    successfulTurnCount: 0,
    lastAssistantTexts: ['', ''],
    agreement: createWaggleAgreementState(),
  }
  return state
}

export function summarizePiWaggleTurnMessages(
  messages: readonly AgentEndEvent['messages'][number][],
  options: PiWaggleTurnSummaryOptions = {},
) {
  const assistantMessages = messages.filter(isAssistantMessage)
  const responseText = assistantMessages.map(assistantText).join('\n\n').trim()
  const hasToolCalls = assistantMessages.some((message) =>
    message.content.some((part) => part.type === 'toolCall'),
  )

  const unresolved = unresolvedToolCalls(messages)
  const errorMessage = terminalErrorAssistantMessage(assistantMessages)
  const { calledAgree, agreeReason } = agreementCall(messages)

  const summary: PiWaggleTurnSummary = {
    responseText,
    calledAgree,
    ...(agreeReason === undefined ? {} : { agreeReason }),
    madeChanges: madeProjectChanges(assistantMessages),
    hasToolCalls,
    unresolvedToolCalls: unresolved,
    aborted: assistantTurnWasAborted(assistantMessages),
    ...(errorMessage
      ? {
          terminalError: errorMessage.errorMessage ?? 'Pi assistant run ended with error.',
          ...(options.isRecoverableError
            ? { terminalErrorRecoverable: options.isRecoverableError(errorMessage) }
            : {}),
        }
      : {}),
  }
  return summary
}

function recoverableErrorDecision(state: PiWaggleStopPolicyState, reason: string) {
  const nextConsecutiveErrorTurns = state.consecutiveErrorTurns + 1
  const nextState: PiWaggleStopPolicyState = {
    ...state,
    consecutiveErrorTurns: nextConsecutiveErrorTurns,
  }

  if (nextConsecutiveErrorTurns >= MAX_RECOVERABLE_ERROR_TURNS) {
    const decision: PiWaggleStopPolicyDecision = {
      continue: false,
      state: nextState,
      turnSucceeded: false,
      stop: { classification: 'stopped', reason },
    }
    return decision
  }

  const decision: PiWaggleStopPolicyDecision = {
    continue: true,
    state: nextState,
    turnSucceeded: false,
  }
  return decision
}

export function evaluatePiWaggleStopPolicy(input: {
  readonly config: WaggleConfig
  readonly turnNumber: number
  readonly summary: PiWaggleTurnSummary
  readonly state: PiWaggleStopPolicyState
  readonly agentLabel: string
}) {
  if (input.summary.aborted) {
    const decision: PiWaggleStopPolicyDecision = {
      continue: false,
      state: input.state,
      turnSucceeded: false,
      stop: {
        classification: 'stopped',
        reason: 'Waggle stopped because the assistant turn was aborted.',
      },
    }
    return decision
  }

  if (input.summary.terminalError && input.summary.terminalErrorRecoverable === false) {
    const decision: PiWaggleStopPolicyDecision = {
      continue: false,
      state: input.state,
      turnSucceeded: false,
      stop: {
        classification: 'stopped',
        reason: `Waggle stopped because ${input.agentLabel} failed: ${input.summary.terminalError}`,
      },
    }
    return decision
  }

  if (input.summary.terminalError) {
    return recoverableErrorDecision(input.state, input.summary.terminalError)
  }

  if (input.summary.unresolvedToolCalls.length > 0) {
    const tools = summarizeToolNames(input.summary.unresolvedToolCalls)
    const decision: PiWaggleStopPolicyDecision = {
      continue: false,
      state: input.state,
      turnSucceeded: false,
      stop: {
        classification: 'stopped',
        reason: `Waggle stopped because ${input.agentLabel} has unresolved tool calls (${tools}).`,
      },
    }
    return decision
  }

  if (input.summary.responseText.length === 0 && !input.summary.hasToolCalls) {
    return recoverableErrorDecision(input.state, 'Agent turn produced no useful output.')
  }

  const agreement = recordWaggleAgreementTurn(input.state.agreement, {
    turnNumber: input.turnNumber,
    calledAgree: input.summary.calledAgree,
    madeChanges: input.summary.madeChanges,
    ...(input.summary.agreeReason === undefined ? {} : { agreeReason: input.summary.agreeReason }),
  })
  const nextState: PiWaggleStopPolicyState = {
    consecutiveErrorTurns: 0,
    successfulTurnCount: input.state.successfulTurnCount + 1,
    lastAssistantTexts: [input.state.lastAssistantTexts[1], input.summary.responseText],
    agreement: agreement.state,
  }

  if (input.config.stop.stopEarlyOnAgreement) {
    const consensus = agreement.reached
      ? toolAgreementResult(agreement.state)
      : checkConsensus(
          nextState.lastAssistantTexts,
          input.turnNumber + 1,
          input.config.stop.maxTurns,
        )
    if (consensus.reached) {
      const decision: PiWaggleStopPolicyDecision = {
        continue: false,
        state: nextState,
        turnSucceeded: true,
        consensus,
        stop: {
          classification: 'complete',
          reason: `Agreement reached: ${consensus.reason}`,
        },
      }
      return decision
    }
  }

  const turnDecision = decideNextWaggleTurn(input.config, { turnNumber: input.turnNumber })
  if (!turnDecision.continue) {
    const decision: PiWaggleStopPolicyDecision = {
      continue: false,
      state: nextState,
      turnSucceeded: true,
      stop: {
        classification: 'complete',
        reason: `Reached maximum turns (${String(nextState.successfulTurnCount)})`,
      },
    }
    return decision
  }

  const decision: PiWaggleStopPolicyDecision = {
    continue: true,
    state: nextState,
    turnSucceeded: true,
  }
  return decision
}
