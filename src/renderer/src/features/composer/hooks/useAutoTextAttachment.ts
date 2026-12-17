import { PERCENT_BASE } from '@shared/constants/math'
import type { PreparedAttachment } from '@shared/types/agent'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { DRAFT_CHANGED_MESSAGE } from '../lib/attachment-refusal-messages'
import { trackAttachmentPreparation } from '../state/composer-activity-store'
import { discardPreparedAttachments } from '../state/composer-attachment-lifecycle'
import { useComposerInputGuard } from './useComposerInputGuard'

const LONG_PROMPT_THRESHOLD = 12_000
const MAX_ATTACHMENTS = 5
const PENDING_ATTACHMENT_DISMISS_DELAY_MS = 1200
const AUTO_PASTE_ATTACHMENT_NAME_PREFIX = 'Pasted Text '
const AUTO_PASTE_ATTACHMENT_FILE_EXTENSION = '.md'
const LONG_PASTE_RETRY_ADVICE = 'Paste it again, or attach it as a file.'

/** Why the long paste did not attach, and what to do: the Host's reason, never a bare failure. */
function longPasteFailedMessage(cause: unknown) {
  const reason = ipcFailureMessage(cause, '').replace(/\.$/u, '')
  return reason
    ? `Could not turn the long paste into an attachment: ${reason}. ${LONG_PASTE_RETRY_ADVICE}`
    : `Could not turn the long paste into an attachment. ${LONG_PASTE_RETRY_ADVICE}`
}

const logger = createRendererLogger('auto-text-attachment')

export interface PendingTextAttachmentChip {
  operationId: string
  name: string
  progressPercent: number
  status: 'preparing' | 'ready'
  attachmentId: string | null
}

interface UseAutoTextAttachmentOptions {
  readonly disabled?: boolean
  attachments: PreparedAttachment[]
  /** Attachments still being prepared for this draft, long pastes included: each holds a slot. */
  readonly preparingCount: number
  addAttachments: (attachments: PreparedAttachment[]) => void
  removeAttachment: (attachmentId: string) => void
  setAttachmentError: (error: string | null) => void
  onToast?: (message: string) => void
}

export function useAutoTextAttachment({
  disabled = false,
  attachments,
  preparingCount,
  addAttachments,
  removeAttachment,
  setAttachmentError,
  onToast,
}: UseAutoTextAttachmentOptions) {
  const captureInputGuard = useComposerInputGuard(disabled)
  const nextAutoPasteAttachmentIndexRef = useRef(1)
  const pendingAttachmentTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const [pendingTextAttachmentChips, setPendingTextAttachmentChips] = useState<
    PendingTextAttachmentChip[]
  >([])

  const preparingPendingCount = pendingTextAttachmentChips.filter(
    (chip) => chip.status === 'preparing',
  ).length
  const hasPreparingTextAttachment = preparingPendingCount > 0

  function clearPendingChip(operationId: string) {
    const timer = pendingAttachmentTimersRef.current.get(operationId)
    if (timer) {
      clearTimeout(timer)
      pendingAttachmentTimersRef.current.delete(operationId)
    }
    setPendingTextAttachmentChips((chips) =>
      chips.filter((chip) => chip.operationId !== operationId),
    )
  }

  async function handleAutoConvertLongPaste(
    pastedText: string,
    operationId: string,
    chipName: string,
  ) {
    const isCurrentDraft = captureInputGuard()
    const trimmedPastedText = pastedText.trim()
    if (!trimmedPastedText) return

    const outcome = await trackAttachmentPreparation(
      // Named by the Host, so the sent message's copy shows, and matches, the chip's name.
      api.prepareAttachmentFromText(trimmedPastedText, operationId, chipName).then(
        (attachment) => ({ attachment, error: null }),
        (error: unknown) => {
          logger.warn('Failed to convert a long paste to an attachment', { error: String(error) })
          return { attachment: null, error }
        },
      ),
      // Listed only so a quote or file started meanwhile counts its slot; its own chip shows it.
      [chipName],
      { chip: false },
    )
    const autoAttachment = outcome.attachment
    if (!autoAttachment) {
      // Intercepting the paste left the editor untouched, so the text is gone unless this says so;
      // any newer typing is preserved. The toast says so even after a move to another draft.
      clearPendingChip(operationId)
      const message = longPasteFailedMessage(outcome.error)
      if (isCurrentDraft()) setAttachmentError(message)
      onToast?.(message)
      return
    }
    if (!isCurrentDraft()) {
      clearPendingChip(operationId)
      discardPreparedAttachments([autoAttachment])
      onToast?.(DRAFT_CHANGED_MESSAGE)
      return
    }

    setAttachmentError(null)
    addAttachments([autoAttachment])
    setPendingTextAttachmentChips((chips) =>
      chips.map((chip) =>
        chip.operationId === operationId
          ? {
              ...chip,
              status: 'ready',
              progressPercent: PERCENT_BASE,
              attachmentId: autoAttachment.id,
            }
          : chip,
      ),
    )

    const dismissTimer = setTimeout(() => {
      setPendingTextAttachmentChips((chips) =>
        chips.filter((chip) => chip.operationId !== operationId),
      )
      pendingAttachmentTimersRef.current.delete(operationId)
    }, PENDING_ATTACHMENT_DISMISS_DELAY_MS)
    pendingAttachmentTimersRef.current.set(operationId, dismissTimer)
    onToast?.('Long prompt auto-converted to file attachment.')
  }

  function checkAndConvertPaste(pastedText: string, currentEditorText: string) {
    if (disabled || !pastedText) return false

    const nextValue = `${currentEditorText}${pastedText}`
    const usedAttachmentSlots = attachments.length + preparingCount
    const shouldAutoConvert =
      nextValue.trim().length > LONG_PROMPT_THRESHOLD && usedAttachmentSlots < MAX_ATTACHMENTS
    if (!shouldAutoConvert) return false

    const operationId = globalThis.crypto.randomUUID()
    const chipName = `${AUTO_PASTE_ATTACHMENT_NAME_PREFIX}${String(nextAutoPasteAttachmentIndexRef.current)}${AUTO_PASTE_ATTACHMENT_FILE_EXTENSION}`
    nextAutoPasteAttachmentIndexRef.current += 1

    setPendingTextAttachmentChips((chips) => [
      ...chips,
      {
        operationId,
        name: chipName,
        progressPercent: 0,
        status: 'preparing',
        attachmentId: null,
      },
    ])

    void handleAutoConvertLongPaste(pastedText, operationId, chipName)
    return true
  }

  function removePendingTextAttachment(operationId: string, attachmentId: string) {
    removeAttachment(attachmentId)
    setPendingTextAttachmentChips((chips) =>
      chips.filter((entry) => entry.operationId !== operationId),
    )
  }

  useEffect(() => {
    const unsubscribe = api.onPrepareAttachmentFromTextProgress((payload) => {
      setPendingTextAttachmentChips((chips) =>
        chips.map((chip) =>
          chip.operationId === payload.operationId
            ? {
                ...chip,
                progressPercent: payload.progressPercent,
                status: payload.stage === 'completed' ? 'ready' : chip.status,
              }
            : chip,
        ),
      )
    })

    return () => {
      unsubscribe()
      for (const timer of pendingAttachmentTimersRef.current.values()) {
        clearTimeout(timer)
      }
      pendingAttachmentTimersRef.current.clear()
    }
  }, [])

  return {
    pendingTextAttachmentChips,
    hasPreparingTextAttachment,
    checkAndConvertPaste,
    removePendingTextAttachment,
  }
}
