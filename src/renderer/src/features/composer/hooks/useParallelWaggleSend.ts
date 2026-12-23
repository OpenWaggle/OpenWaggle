import type { AgentSendPayload } from '@shared/types/agent'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import {
  createGroupCommand,
  parallelSendBlock,
  parallelSendHint,
} from '../lib/parallel-waggle-draft'
import { incompleteVariantLabel, resolvedVariantsForSend } from '../lib/parallel-waggle-variants'
import { useComposerStore } from '../state/composer-store'

async function runParallelWaggleSend({
  payload,
  projectPath,
  idempotencyKey,
  openGroup,
  onToast,
}: {
  readonly payload: AgentSendPayload
  readonly projectPath: string | null
  readonly idempotencyKey: string
  readonly openGroup: ((groupId: string) => void) | undefined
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
    // A started group opens on its Overview, which lists the Attempts as they run.
    const { group } = outcome
    return () => {
      if (group) openGroup?.(String(group.id))
    }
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
 * Resolves to what opens the result once the group started, or null when it did not. Opening is
 * the caller's `openGroup`: navigation belongs to a component under the Router, and this hook
 * runs in `useComposerSubmission`, which must render without one.
 */
export function useParallelWaggleSend({
  projectPath,
  onToast,
  openGroup,
}: {
  readonly projectPath: string | null
  readonly onToast?: (message: string) => void
  readonly openGroup: ((groupId: string) => void) | undefined
}) {
  return (payload: AgentSendPayload, idempotencyKey: string) =>
    runParallelWaggleSend({ payload, projectPath, idempotencyKey, openGroup, onToast })
}
