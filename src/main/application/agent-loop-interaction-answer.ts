import {
  type InteractionRespondent,
  personOnlyRefusalMessage,
  respondentMayAnswer,
} from '@shared/domain/interaction-respondents'
import type {
  AgentLoopInteraction,
  AgentLoopInteractionResponseInput,
  AgentLoopInteractionSubmitResult,
} from '@shared/types/agent-loop-interaction'
import { noteTextIsValid } from './agent-loop-note-approval-response'
import { usageLimitAnswerRefusal } from './agent-loop-usage-limit-response'

/**
 * Who answers: a person surface or automation, which the answer's caller decides
 * (`interaction-respondents.ts`), and, for a Session Control command, whether it came as an
 * approval (`approval-respond`) or a response (`request-respond`).
 */
export interface AgentLoopInteractionAnswerer {
  readonly respondent: InteractionRespondent
  readonly channel?: 'approval' | 'response'
}

type PendingInteraction = Exclude<AgentLoopInteraction, { readonly kind: 'notify' }>

function invalidResponse(message: string) {
  return {
    ok: false,
    error: { code: 'invalid-response-payload', message },
  } satisfies AgentLoopInteractionSubmitResult
}

function mismatch(message: string) {
  return {
    ok: false,
    error: { code: 'interaction-mismatch', message },
  } satisfies AgentLoopInteractionSubmitResult
}

function selectedChoiceIsValid(
  interaction: PendingInteraction,
  response: AgentLoopInteractionResponseInput['response'],
) {
  if (interaction.kind !== 'select' || response.kind !== 'select') return true
  return response.selected === null || interaction.choices.includes(response.selected)
}

function channelMismatch(interaction: PendingInteraction, channel: 'approval' | 'response') {
  const isAuthorization = interaction.kind === 'confirm' && interaction.purpose === 'authorization'
  if ((channel === 'approval') === isAuthorization) return undefined
  return mismatch(
    isAuthorization
      ? 'Authorization requests require sessions:approve authority.'
      : 'This interaction requires sessions:respond authority.',
  )
}

/**
 * Why the answer may not settle the pending interaction, or undefined when it may. An answer from
 * automation to one only a person answers is refused before anything else about it is read, and
 * the interaction stays pending for the person (ADR 0088, amended 2026-12-16).
 */
export function answerRefusal(
  interaction: PendingInteraction,
  input: AgentLoopInteractionResponseInput,
  answerer: AgentLoopInteractionAnswerer,
) {
  if (!respondentMayAnswer(interaction, answerer.respondent)) {
    return {
      ok: false,
      error: {
        code: 'interaction-requires-person',
        message: personOnlyRefusalMessage(interaction),
      },
    } satisfies AgentLoopInteractionSubmitResult
  }
  if (interaction.kind !== input.kind) {
    return mismatch('Interaction response kind does not match the pending request.')
  }
  const wrongChannel =
    answerer.channel === undefined ? undefined : channelMismatch(interaction, answerer.channel)
  if (wrongChannel) return wrongChannel
  if (input.kind !== input.response.kind) {
    return invalidResponse('Interaction response payload kind does not match the request kind.')
  }
  if (!selectedChoiceIsValid(interaction, input.response)) {
    return invalidResponse('Selected value is not one of the pending select choices.')
  }
  if (!noteTextIsValid({ interaction, response: input.response })) {
    return invalidResponse('Only an approved note save can carry edited note text.')
  }
  const usageLimitRefusal = usageLimitAnswerRefusal({ interaction, response: input.response })
  if (usageLimitRefusal !== undefined) return invalidResponse(usageLimitRefusal)
  return undefined
}
