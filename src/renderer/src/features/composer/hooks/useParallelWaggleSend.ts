import type { AgentSendPayload } from '@shared/types/agent'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { useNavigate } from '@tanstack/react-router'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import {
  createGroupCommand,
  parallelSendBlock,
  parallelSendHint,
} from '../lib/parallel-waggle-draft'
import { incompleteVariantLabel, resolvedVariantsForSend } from '../lib/parallel-waggle-variants'
import { useComposerStore } from '../state/composer-store'

type Navigate = ReturnType<typeof useNavigate>

/** A started group opens on its Overview, which lists the Attempts as they run. */
function openStartedGroup(navigate: Navigate, group: ParallelWaggleGroupSummary | null) {
  if (!group) return
  void navigate({ to: '/parallel-waggle/$groupId', params: { groupId: String(group.id) } })
}

async function runParallelWaggleSend({
  payload,
  projectPath,
  idempotencyKey,
  navigate,
  onToast,
}: {
  readonly payload: AgentSendPayload
  readonly projectPath: string | null
  readonly idempotencyKey: string
  readonly navigate: Navigate
  readonly onToast: ((message: string) => void) | undefined
}) {
  const draft = useComposerStore.getState().parallelWaggle
  if (!draft) return null
  try {
    // Read as it is now: the page's defaults may have changed since the dock showed them.
    const defaults = await api.getParallelWaggleDefaults()
    const block = parallelSendBlock(draft, defaults)
    if (block) {
      onToast?.(parallelSendHint(block, draft.models, draft))
      return null
    }
    const variants = resolvedVariantsForSend(draft, payload.text)
    if (variants) {
      const missing = incompleteVariantLabel(variants, payload.attachments.length > 0)
      if (missing) {
        onToast?.(`Prompt variant ${missing} needs a prompt and at least one model.`)
        return null
      }
    }
    const outcome = await api.createParallelWaggleGroup(
      createGroupCommand({
        idempotencyKey,
        projectPath,
        prompt: { text: payload.text, attachments: payload.attachments },
        draft,
        defaults,
      }),
    )
    if (outcome.status === 'refused') {
      onToast?.(outcome.message)
      return null
    }
    return () => openStartedGroup(navigate, outcome.group)
  } catch (cause) {
    onToast?.(ipcFailureMessage(cause, 'Could not start the Parallel Waggle.'))
    return null
  }
}

/**
 * Sends the composer's message to every model of its Parallel Waggle (`parallel-waggle:create-group`):
 * the Host starts one root Session per Attempt. A refusal or a failed call shows as a toast and
 * leaves the draft as it was.
 *
 * Resolves to what opens the result once the group started, or null when it did not.
 */
export function useParallelWaggleSend({
  projectPath,
  onToast,
}: {
  readonly projectPath: string | null
  readonly onToast?: (message: string) => void
}) {
  const navigate = useNavigate()

  return (payload: AgentSendPayload, idempotencyKey: string) =>
    runParallelWaggleSend({ payload, projectPath, idempotencyKey, navigate, onToast })
}
