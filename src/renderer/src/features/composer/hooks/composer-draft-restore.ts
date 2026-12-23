import type { AgentSendPayload, PreparedAttachment } from '@shared/types/agent'
import type { WagglePreset } from '@shared/types/waggle'
import type { LexicalEditor } from 'lexical'
import { setEditorDraft } from '../lib/lexical-utils'
import { useComposerStore } from '../state/composer-store'
import { attachmentLimitReason } from './composer-submission-support'

function mergeDraftText(submitted: string, current: string) {
  if (!submitted || submitted === current) return current
  return current ? `${submitted}\n\n${current}` : submitted
}

function mergeDraftAttachments(
  submitted: readonly PreparedAttachment[],
  current: readonly PreparedAttachment[],
) {
  return [
    ...new Map(
      [...submitted, ...current].map((attachment) => [attachment.id, attachment]),
    ).values(),
  ]
}

/** Puts a failed send's text and attachments back into the draft it came from. */
export function restoreFailedSendDraft(
  payload: AgentSendPayload,
  contextKey: string | null,
  submittedPreset: WagglePreset | null,
  editor: LexicalEditor | null,
) {
  const state = useComposerStore.getState()
  if (state.activeDraftContextKey === contextKey) {
    const input = mergeDraftText(payload.text, state.input)
    const preset = state.selectedWagglePreset ?? submittedPreset
    const attachments = mergeDraftAttachments(payload.attachments, state.attachments)
    state.setInput(input)
    state.replaceAttachments(attachments)
    state.setSelectedWagglePreset(preset)
    if (editor) setEditorDraft(editor, input)
    return attachmentLimitReason(attachments)
  }
  if (!contextKey) return null
  const current = state.getScopedDraft(contextKey)
  const attachments = mergeDraftAttachments(payload.attachments, current?.attachments ?? [])
  state.saveScopedDraft(contextKey, {
    input: mergeDraftText(payload.text, current?.input ?? ''),
    attachments,
    wagglePreset: current?.wagglePreset ?? submittedPreset,
  })
  return attachmentLimitReason(attachments)
}
