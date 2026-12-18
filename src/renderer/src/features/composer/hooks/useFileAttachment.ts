import type { PreparedAttachment } from '@shared/types/agent'
import { useRef, useState } from 'react'
import { withFinally } from '@/shared/lib/async-outcome'
import { registerAttachmentPreviewUrls } from '@/shared/lib/attachment-preview-urls'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { DRAFT_CHANGED_MESSAGE } from '../lib/attachment-refusal-messages'
import { captureComposerFocusReturn } from '../lib/composer-focus-return'
import { trackAttachmentPreparation } from '../state/composer-activity-store'
import { discardPreparedAttachments } from '../state/composer-attachment-lifecycle'
import { useComposerInputGuard } from './useComposerInputGuard'

const logger = createRendererLogger('file-attachment')

const MAX_ATTACHMENTS = 5

interface UseFileAttachmentParams {
  readonly disabled?: boolean
  readonly projectPath: string | null
  readonly attachments: readonly PreparedAttachment[]
  readonly preparingPendingCount: number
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
  /**
   * Takes a paste that carries files or a clipboard image, and answers whether it did. `false`
   * leaves the paste to the editor's text handling (ADR 0068).
   */
  readonly handlePaste: (event: ClipboardEvent) => boolean
  readonly handleAttachFiles: (event: React.ChangeEvent<HTMLInputElement>) => Promise<void>
}

/** The name a pasted clipboard image is attached under; it carries no name of its own. */
const PASTED_IMAGE_NAME = 'pasted-image.png'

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

const ATTACHMENT_FAILED_MESSAGE = 'Failed to prepare attachments.'
const CAPACITY_MESSAGE = `A message can include up to ${String(MAX_ATTACHMENTS)} attachments.`
const NOTHING_ATTACHABLE_MESSAGE =
  'Nothing here could be attached: only files on disk and images can be.'

/**
 * Tells the person why an attachment was refused: the Host's reason without Electron's transport
 * prefix, as a toast always and in the composer when the draft that took the paste is still the
 * one shown. A refusal is never dropped silently, even after the person moved to another draft.
 */
function reportAttachmentError(
  err: unknown,
  setAttachmentError: (error: string | null) => void,
  onToast: ((message: string) => void) | undefined,
  isCurrentDraft: () => boolean = () => true,
) {
  const message = ipcFailureMessage(err, ATTACHMENT_FAILED_MESSAGE)
  logger.warn('Failed to prepare selected file attachments', { error: message })
  if (isCurrentDraft()) setAttachmentError(message)
  onToast?.(message)
}

/** A refusal the composer decides itself, before anything is sent. */
function reportRefusal(
  message: string,
  setAttachmentError: (error: string | null) => void,
  onToast: ((message: string) => void) | undefined,
) {
  setAttachmentError(message)
  onToast?.(message)
}

/** A composer with no project is a Chat's, which takes files of any type (ADR 0076). */
function prepareSelectedFiles(projectPath: string | null, files: readonly File[]) {
  return projectPath === null
    ? api.prepareChatAttachments(files)
    : api.prepareAttachments(projectPath, files)
}

/** What attached, and what was refused for its type or for the attachment limit. */
function attachedMessage(attached: number, skipped: number, overCapacity: number) {
  const parts = [`Attached ${String(attached)} file${attached === 1 ? '' : 's'}.`]
  if (skipped > 0) {
    parts.push(`${String(skipped)} could not be attached: only files on disk and images can be.`)
  }
  if (overCapacity > 0) parts.push(CAPACITY_MESSAGE)
  return parts.join(' ')
}

interface PrepareAndAttachInput {
  readonly projectPath: string | null
  readonly files: readonly File[]
  /** Files past the attachment limit, refused before anything was sent. */
  readonly overCapacity: number
  readonly addAttachments: (attachments: PreparedAttachment[]) => void
  readonly setAttachmentError: (error: string | null) => void
  readonly onToast: ((message: string) => void) | undefined
  readonly isCurrentDraft: () => boolean
  /** Puts the caret back in the composer once the files are in the draft. */
  readonly returnFocus: () => void
}

async function prepareAndAttach(input: PrepareAndAttachInput) {
  const { files, setAttachmentError, onToast, isCurrentDraft } = input
  try {
    setAttachmentError(null)
    const prepared = await trackAttachmentPreparation(
      prepareSelectedFiles(input.projectPath, files),
      files.map((file) => file.name),
    )
    if (!isCurrentDraft()) {
      // The draft that took them is gone: the Host's copies stop counting against its quota.
      discardPreparedAttachments(prepared.map(({ attachment }) => attachment))
      if (prepared.length > 0) onToast?.(DRAFT_CHANGED_MESSAGE)
      return
    }
    if (prepared.length === 0) {
      reportRefusal(NOTHING_ATTACHABLE_MESSAGE, setAttachmentError, onToast)
      return
    }
    registerAttachmentPreviewUrls(prepared, files)
    input.addAttachments(prepared.map(({ attachment }) => attachment))
    input.returnFocus()
    onToast?.(attachedMessage(prepared.length, files.length - prepared.length, input.overCapacity))
  } catch (err) {
    reportAttachmentError(err, setAttachmentError, onToast, isCurrentDraft)
  }
}

/** The clipboard's image as a prepared attachment, or null when the clipboard holds none. */
async function prepareClipboardImage() {
  const image = await api.readClipboardImage()
  if (!image) return null
  return api.prepareImageAttachment(image.bytes, PASTED_IMAGE_NAME, image.mimeType)
}

/**
 * The clipboard read and the attachment it becomes, at module scope for the React Compiler.
 * `isCurrentDraft` and `returnFocus` are captured by the caller before the first await.
 */
async function attachClipboardImageFromShell(input: {
  readonly addAttachments: (attachments: PreparedAttachment[]) => void
  readonly isCurrentDraft: () => boolean
  readonly returnFocus: () => void
  readonly onToast: ((message: string) => void) | undefined
  readonly setAttachmentError: (error: string | null) => void
}) {
  try {
    input.setAttachmentError(null)
    const attachment = await trackAttachmentPreparation(prepareClipboardImage(), [
      PASTED_IMAGE_NAME,
    ])
    if (!attachment) return
    if (!input.isCurrentDraft()) {
      discardPreparedAttachments([attachment])
      input.onToast?.(DRAFT_CHANGED_MESSAGE)
      return
    }
    input.addAttachments([attachment])
    input.returnFocus()
    input.onToast?.('Attached 1 file.')
  } catch (err) {
    reportAttachmentError(err, input.setAttachmentError, input.onToast, input.isCurrentDraft)
  }
}

export function useFileAttachment({
  disabled = false,
  projectPath,
  attachments,
  preparingPendingCount,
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
    event.preventDefault()
    if (disabled) return
    dragCounterRef.current++
    if (event.dataTransfer.types.includes('Files')) {
      setIsDragOver(true)
    }
  }

  function handleDragLeave(event: React.DragEvent) {
    event.preventDefault()
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) {
      setIsDragOver(false)
    }
  }

  function handleDragOver(event: React.DragEvent) {
    event.preventDefault()
    if (disabled || isAtCapacity) {
      event.dataTransfer.dropEffect = 'none'
    }
  }

  async function validateAndAttach(files: readonly File[]) {
    if (disabled) return
    if (files.length === 0) return
    if (isAtCapacity) {
      reportRefusal(CAPACITY_MESSAGE, setAttachmentError, onToast)
      return
    }
    // The files past the remaining slots are refused, and the toast says so.
    await prepareAndAttach({
      projectPath,
      files: files.slice(0, remainingSlots),
      overCapacity: Math.max(0, files.length - remainingSlots),
      addAttachments,
      setAttachmentError,
      onToast,
      isCurrentDraft: captureInputGuard(),
      returnFocus: captureComposerFocusReturn(),
    })
  }

  async function handleDrop(event: React.DragEvent) {
    event.preventDefault()
    dragCounterRef.current = 0
    setIsDragOver(false)

    try {
      await validateAndAttach(Array.from(event.dataTransfer.files))
    } catch (err) {
      reportAttachmentError(err, setAttachmentError, onToast)
    }
  }

  /**
   * A clipboard image has no file and no name, so the desktop shell reads the system clipboard and
   * its bytes become the attachment (ADR 0068). Its own `try`/`catch` lives at module scope: value
   * blocks inside one in the hook's scope leave the whole composer uncompiled.
   */
  function attachClipboardImage() {
    if (disabled) return
    if (isAtCapacity) {
      reportRefusal(CAPACITY_MESSAGE, setAttachmentError, onToast)
      return
    }
    void attachClipboardImageFromShell({
      addAttachments,
      isCurrentDraft: captureInputGuard(),
      returnFocus: captureComposerFocusReturn(),
      onToast,
      setAttachmentError,
    })
  }

  /**
   * Files on the clipboard win, then an image with no accompanying text. Text pasted alongside an
   * image is what the person meant, so that paste stays with the editor (ADR 0068).
   */
  function handlePaste(event: ClipboardEvent) {
    if (disabled) return false
    const files = pastedFiles(event)
    if (files.length > 0) {
      void validateAndAttach(files)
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
          reportAttachmentError(err, setAttachmentError, onToast)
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
    handlePaste,
    handleAttachFiles,
  }
}
