/**
 * The usage-limit pause's Pi adapter (ADR 0092). When a classic Run's last response failed on a
 * provider's usage limit or exhausted credits, the Run does not settle: before Pi settles it
 * (`agent_before_settle`), this asks the application layer for the person's decision, which can
 * take as long as the person does. Continue switches Pi to the picked model with `setModel`;
 * Continue and a reset that came then retry the same step as Pi's own retry does: the failed
 * response leaves the model's context (`context_edit` to null) and Pi continues from the request
 * before it, so no tool call runs again. Stop lets the Run settle on the error.
 */
import type {
  AgentBeforeSettleEvent,
  ExtensionContext,
  SessionEntry,
} from '@earendil-works/pi-coding-agent'
import { parseModelRef } from '@shared/types/llm'
import { createLogger } from '../../logger'
import type { AgentKernelUsageLimitPause } from '../../ports/agent-kernel-usage-limit-pause'
import type { SynchronousExtensionFactory } from './synchronous-extension-factory'

const logger = createLogger('usage-limit-pause')

type PiExtensionApi = Parameters<SynchronousExtensionFactory>[0]
type MessageEntry = Extract<SessionEntry, { readonly type: 'message' }>
type PiAssistantMessage = Extract<MessageEntry['message'], { readonly role: 'assistant' }>

interface FailedResponse {
  readonly entryId: string
  readonly message: PiAssistantMessage
  readonly errorMessage: string
}

/** The Run's last model response, when it failed with an error and is still in the context. */
function failedLastResponse(event: AgentBeforeSettleEvent) {
  const entries = event.context.contextEntries
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const projected = entries[index]
    const source = projected?.sourceEntry
    if (!projected || source?.type !== 'message' || projected.messages.length === 0) continue
    const { message } = source
    if (message.role !== 'assistant') return null
    if (message.stopReason !== 'error' || !message.errorMessage) return null
    const failed: FailedResponse = {
      entryId: source.id,
      message,
      errorMessage: message.errorMessage,
    }
    return failed
  }
  return null
}

/** Switches Pi to the picked model; false when Pi does not know it or cannot authenticate it. */
async function selectModel(
  pi: PiExtensionApi,
  modelRegistry: ExtensionContext['modelRegistry'],
  modelRef: string,
) {
  const parsed = parseModelRef(modelRef)
  const model = parsed ? modelRegistry.find(parsed.provider, parsed.modelId) : undefined
  if (!model) return false
  return pi.setModel(model)
}

export interface UsageLimitPauseExtensionOptions {
  /**
   * The exact reset the provider's headers named for a failed response of this Run, when the
   * Run's rate-limit extension read one (#735): it wins over the rounded reset in the error's words.
   */
  readonly resetsAtOf?: (response: PiAssistantMessage) => number | undefined
}

export function createUsageLimitPauseExtension(
  pause: AgentKernelUsageLimitPause,
  options: UsageLimitPauseExtensionOptions = {},
) {
  return ((pi) => {
    pi.on('agent_before_settle', async (event, ctx) => {
      if (event.outcome !== 'error') return undefined
      const failed = failedLastResponse(event)
      if (!failed || !pause.pauses(failed.errorMessage)) return undefined
      const resetsAt = options.resetsAtOf?.(failed.message)
      const decision = await pause.decide({
        errorMessage: failed.errorMessage,
        model: `${failed.message.provider}/${failed.message.model}`,
        failedAt: failed.message.timestamp,
        ...(resetsAt === undefined ? {} : { resetsAt }),
      })
      if (decision.kind === 'cancelled') return undefined
      if (decision.kind === 'stop') {
        pause.endRun(failed.errorMessage)
        return undefined
      }
      if (decision.kind === 'continue') {
        if (!(await selectModel(pi, ctx.modelRegistry, decision.model))) {
          logger.warn('A usage-limit pause could not switch Pi to the picked model', {
            model: decision.model,
          })
          pause.endRun(failed.errorMessage)
          return undefined
        }
        // Apply after setModel: Pi's setModel resets thinking level via _getThinkingLevelForModelSwitch.
        if (decision.thinkingLevel !== undefined) {
          pi.setThinkingLevel(decision.thinkingLevel)
        }
      }
      return {
        entries: [
          ...event.entries,
          { type: 'context_edit' as const, targetId: failed.entryId, replacement: null },
        ],
        continue: true,
      }
    })
  }) satisfies SynchronousExtensionFactory
}
