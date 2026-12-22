import type { PreparedAttachment } from '@shared/types/agent'
import type { ModelAttachmentCapabilities } from '@shared/utils/attachment-limits'
import { useRef, useState } from 'react'
import { withFinally } from '@/shared/lib/async-outcome'
import { captureComposerFocusReturn } from '../lib/composer-focus-return'
import { FILE_ATTACHMENT_INTAKE_HOST } from '../lib/file-attachment-intake-host'
import { isExternalFileDrag } from '../lib/queued-message-drag'
import { useComposerInputGuard } from './useComposerInputGuard'

const MAX_ATTACHMENTS = 5
const ATTACHMENT_FAILED_MESSAGE = 'Failed to prepare attachments.'

const loadFileAttachmentIntake = () => import('../lib/file-attachment-intake')

function reportIntakeLoadError(
  err: unknown,
  setAttachmentError: (error: string | null) => void,
  onToast: ((message: string) => void) | undefined,
  isCurrentDraft: () => boolean = () => true,
) {
  const message = FILE_ATTACHMENT_INTAKE_HOST.ipcFailureMessage(err, ATTACHMENT_FAILED_MESSAGE)
  FILE_ATTACHMENT_INTAKE_HOST.logger.warn('Failed to prepare selected file attachments', {
    error: message,
  })
  if (isCurrentDraft()) setAttachmentError(message)
  onToast?.(message)
}

interface UseFileAttachmentParams {
  readonly disabled?: boolean
  readonly projectPath: string | null
  readonly attachments: readonly PreparedAttachment[]
  readonly preparingPendingCount: number
  readonly selectedModelCapabilities?: ModelAttachmentCapabilities
  readonly addAttachments: (attachments: PreparedAttachment[]) => void
  readonly setAttachmentError: (error: string | null) => void
  readonly onToast?: (message: string) => void
}

export interface UseFileAttachmentResult {
  readonly isDragOver: boolean
  readonly isAtCapacity: boolean
  readonly handleDragEnter: (event: React.DragEvent) => void
  readonly handleDragLeave: (event: React.DragEvent) => void
  readonly handleDragOver: (event: React.DragEvent) => void
  readonly handleDrop: (event: React.DragEvent) => Promise<void>
  readonly handleDropFiles: (files: readonly File[]) => Promise<void>
  /**
   * Takes a paste that carries files or a clipboard image, and answers whether it did. `false`
   * leaves the paste to the editor's text handling (ADR 0068).
   */
  readonly handlePaste: (event: ClipboardEvent) => boolean
  readonly handleAttachFiles: (event: React.ChangeEvent<HTMLInputElement>) => Promise<void>
}

/**
 * The flavours that mean a paste carries text: the three the editor's own paste handler inserts,
 * so a paste one of them serves is never consumed to read a clipboard image instead.
 */
const PASTE_TEXT_TYPES = ['text/plain', 'text/html', 'text/uri-list'] as const

/** The files a paste carries; a clipboard bitmap may arrive only as an item, never as a file. */
function pastedFiles(event: ClipboardEvent) {
  const clipboardData = event.clipboardData
  if (!clipboardData) return []
  const files = Array.from(clipboardData.files)
  if (files.length > 0) return files
  return Array.from(clipboardData.items)
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null)
}

export function useFileAttachment({
  disabled = false,
  projectPath,
  attachments,
  preparingPendingCount,
  selectedModelCapabilities,
  addAttachments,
  setAttachmentError,
  onToast,
}: UseFileAttachmentParams) {
  const [isDragOver, setIsDragOver] = useState(false)
  const dragCounterRef = useRef(0)
  const captureInputGuard = useComposerInputGuard(disabled)

  const usedSlots = attachments.length + preparingPendingCount
  const remainingSlots = Math.max(0, MAX_ATTACHMENTS - usedSlots)
  const isAtCapacity = remainingSlots === 0

  function handleDragEnter(event: React.DragEvent) {
    if (!isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    if (disabled) return
    dragCounterRef.current++
    setIsDragOver(true)
  }

  function handleDragLeave(event: React.DragEvent) {
    if (dragCounterRef.current === 0 && !isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) {
      setIsDragOver(false)
    }
  }

  function handleDragOver(event: React.DragEvent) {
    if (!isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    if (disabled || isAtCapacity) {
      event.dataTransfer.dropEffect = 'none'
    }
  }

  async function validateAndAttach(files: readonly File[]) {
    if (disabled || files.length === 0) return
    const isCurrentDraft = captureInputGuard()
    const returnFocus = captureComposerFocusReturn()
    const intake = await loadFileAttachmentIntake()
    if (!isCurrentDraft()) return
    await intake.validateAndAttachFiles(FILE_ATTACHMENT_INTAKE_HOST, {
      projectPath,
      files,
      remainingSlots,
      existingAttachments: attachments,
      usedSlotsBeforeBatch: usedSlots,
      selectedModelCapabilities,
      addAttachments,
      setAttachmentError,
      onToast,
      isCurrentDraft,
      returnFocus,
    })
  }

  async function handleDropFiles(files: readonly File[]) {
    await validateAndAttach(files).catch((err: unknown) => {
      reportIntakeLoadError(err, setAttachmentError, onToast)
    })
  }

  async function handleDrop(event: React.DragEvent) {
    if (!isExternalFileDrag(event.dataTransfer)) return
    event.preventDefault()
    dragCounterRef.current = 0
    setIsDragOver(false)
    await handleDropFiles(Array.from(event.dataTransfer.files))
  }

  function attachClipboardImage() {
    if (disabled) return
    const isCurrentDraft = captureInputGuard()
    const returnFocus = captureComposerFocusReturn()
    void loadFileAttachmentIntake()
      .then((intake) => {
        if (!isCurrentDraft()) return
        return intake.attachClipboardImageFromShell(FILE_ATTACHMENT_INTAKE_HOST, {
          isAtCapacity,
          existingAttachments: attachments,
          selectedModelCapabilities,
          addAttachments,
          isCurrentDraft,
          returnFocus,
          onToast,
          setAttachmentError,
        })
      })
      .catch((err: unknown) => {
        reportIntakeLoadError(err, setAttachmentError, onToast, isCurrentDraft)
      })
  }

  function handlePaste(event: ClipboardEvent) {
    if (disabled) return false
    const files = pastedFiles(event)
    if (files.length > 0) {
      void handleDropFiles(files)
      return true
    }
    const carriesText = PASTE_TEXT_TYPES.some(
      (type) => (event.clipboardData?.getData(type) ?? '').trim().length > 0,
    )
    if (carriesText) return false
    attachClipboardImage()
    return true
  }

  async function handleAttachFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    await withFinally(
      () =>
        validateAndAttach(files).catch((err: unknown) => {
          reportIntakeLoadError(err, setAttachmentError, onToast)
        }),
      () => {
        event.target.value = ''
      },
    )
  }

  return {
    isDragOver,
    isAtCapacity,
    handleDragEnter,
    handleDragLeave,
    handleDragOver,
    handleDrop,
    handleDropFiles,
    handlePaste,
    handleAttachFiles,
  }
}
