import { useComposerActionStore } from '@/features/composer/state/composer-action-store'
import type { ComposerAttachmentsController } from '../hooks'
import { AutoTextAttachmentChips } from './AutoTextAttachmentChips'
import { ComposerAlerts } from './ComposerAlerts'

interface ComposerHeaderProps {
  readonly attachments: ComposerAttachmentsController
  readonly voiceError: string | null
  readonly onClearVoiceError: () => void
  /** Retry for a failed voice model download (#464). */
  readonly onRetryVoice: (() => void) | null
}

interface ComposerAlertViewModel {
  readonly id: string
  readonly message: string
  readonly onDismiss?: () => void
  readonly action?: { readonly label: string; readonly onClick: () => void }
}

export function ComposerHeader({
  attachments,
  voiceError,
  onClearVoiceError,
  onRetryVoice,
}: ComposerHeaderProps) {
  const branchMessage = useComposerActionStore((s) => s.branchMessage)
  const setBranchMessage = useComposerActionStore((s) => s.setBranchMessage)
  const alerts = buildComposerAlerts({
    attachmentError: attachments.attachmentError,
    clearAttachmentError: attachments.clearAttachmentError,
    voiceError,
    onClearVoiceError,
    onRetryVoice,
    branchMessage,
    clearBranchMessage: () => setBranchMessage(null),
  })

  return (
    // Nothing to show takes no room in a short chat.
    <div className="px-4 pt-3 chat-short:empty:pt-0">
      <AutoTextAttachmentChips
        pendingTextAttachmentChips={attachments.pendingTextAttachmentChips}
        preparingAttachments={attachments.preparingAttachments}
        attachments={attachments.attachments}
        onRemoveAttachment={attachments.removeAttachment}
        onRemovePendingAttachment={attachments.removePendingTextAttachment}
      />
      <ComposerAlerts alerts={alerts} />
    </div>
  )
}

interface BuildComposerAlertsInput {
  readonly attachmentError: string | null
  readonly clearAttachmentError: () => void
  readonly voiceError: string | null
  readonly onClearVoiceError: () => void
  readonly onRetryVoice: (() => void) | null
  readonly branchMessage: string | null
  readonly clearBranchMessage: () => void
}

function buildComposerAlerts({
  attachmentError,
  clearAttachmentError,
  voiceError,
  onClearVoiceError,
  onRetryVoice,
  branchMessage,
  clearBranchMessage,
}: BuildComposerAlertsInput) {
  const alerts: ComposerAlertViewModel[] = []
  appendComposerAlert(alerts, 'attachment-error', attachmentError, clearAttachmentError)
  if (voiceError && onRetryVoice) {
    const action = { label: 'Retry', onClick: onRetryVoice }
    alerts.push({ id: 'voice-error', message: voiceError, onDismiss: onClearVoiceError, action })
  } else {
    appendComposerAlert(alerts, 'voice-error', voiceError, onClearVoiceError)
  }
  appendComposerAlert(alerts, 'branch-message', branchMessage, clearBranchMessage)
  return alerts
}

function appendComposerAlert(
  alerts: ComposerAlertViewModel[],
  id: string,
  message: string | null,
  onDismiss: () => void,
) {
  if (message) alerts.push({ id, message, onDismiss })
}
