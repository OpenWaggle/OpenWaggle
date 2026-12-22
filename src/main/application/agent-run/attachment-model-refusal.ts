import type { AgentSendPayload } from '@shared/types/agent'
import type { SessionDetail } from '@shared/types/session'
import { isInheritedWaggleModelBinding, type WaggleConfig } from '@shared/types/waggle'
import { modelAttachmentLimitError } from '@shared/utils/attachment-limits'
import * as Effect from 'effect/Effect'
import { lastAnsweringModelReference } from '../../domain/session-model-fallback'
import { ProviderService } from '../../ports/provider-service'

function lookupModelCapabilities(modelId: string, projectPath: string | null) {
  return Effect.gen(function* () {
    const providerService = yield* ProviderService
    return yield* providerService.getProviderForModel(modelId, projectPath).pipe(
      Effect.map((provider) => provider.models.find((candidate) => candidate.id === modelId)),
      Effect.catch(() => Effect.succeed(undefined)),
    )
  })
}

function modelRefusalForId(input: {
  readonly modelId: string
  readonly allowSessionFallback: boolean
  readonly session: Pick<SessionDetail, 'messages' | 'projectPath'>
  readonly payload: Pick<AgentSendPayload, 'attachments' | 'text'>
}) {
  return Effect.gen(function* () {
    const primary = yield* lookupModelCapabilities(input.modelId, input.session.projectPath)
    const fallbackId =
      primary || !input.allowSessionFallback
        ? undefined
        : lastAnsweringModelReference(input.session)
    const resolved =
      primary ??
      (fallbackId
        ? yield* lookupModelCapabilities(fallbackId, input.session.projectPath)
        : undefined)
    if (!resolved) return null
    return modelAttachmentLimitError({
      model: {
        name: resolved.name ?? resolved.modelId,
        ...(resolved.input === undefined ? {} : { input: resolved.input }),
        ...(resolved.inputLimits === undefined ? {} : { inputLimits: resolved.inputLimits }),
      },
      attachments: input.payload.attachments,
      promptText: input.payload.text,
    })
  })
}

/**
 * Checks every participating Waggle agent model against `payload`'s attachments before the Run
 * starts, so a text-only agent or stricter `inputLimits` refuses up front instead of failing
 * mid-collaboration.
 */
export function waggleAttachmentModelRefusal(input: {
  readonly config: WaggleConfig
  readonly inheritedModel: string
  readonly session: Pick<SessionDetail, 'messages' | 'projectPath'>
  readonly payload: Pick<AgentSendPayload, 'attachments' | 'text'>
}) {
  if (input.payload.attachments.length === 0) return Effect.succeed(null)
  return Effect.gen(function* () {
    const checked = new Set<string>()
    for (const agent of input.config.agents) {
      const inherited = isInheritedWaggleModelBinding(agent.model)
      const modelId = inherited ? input.inheritedModel : agent.model
      const dedupeKey = `${inherited ? 'inherit' : 'explicit'}:${modelId}`
      if (checked.has(dedupeKey)) continue
      checked.add(dedupeKey)
      const refusal = yield* modelRefusalForId({
        modelId,
        allowSessionFallback: inherited,
        session: input.session,
        payload: input.payload,
      })
      if (refusal !== null) return refusal
    }
    return null
  })
}

/**
 * Refuses a Run whose model (or any participating Waggle agent's model) cannot accept the
 * payload's attachments.
 */
export function sessionAttachmentModelRefusal(input: {
  readonly model: string
  readonly session: Pick<SessionDetail, 'messages' | 'projectPath'>
  readonly payload: Pick<AgentSendPayload, 'attachments' | 'text' | 'waggle'>
}) {
  if (input.payload.attachments.length === 0) return Effect.succeed(null)
  if (input.payload.waggle) {
    return waggleAttachmentModelRefusal({
      config: input.payload.waggle.config,
      inheritedModel: input.model,
      session: input.session,
      payload: input.payload,
    })
  }
  return modelRefusalForId({
    modelId: input.model,
    allowSessionFallback: true,
    session: input.session,
    payload: input.payload,
  })
}
