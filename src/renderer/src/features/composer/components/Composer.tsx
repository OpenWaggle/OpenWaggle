import type { AgentSendPayload } from '@shared/types/agent'
import type { SessionId } from '@shared/types/brand'
import type { LexicalEditor } from 'lexical'
import type { ReactNode, RefObject } from 'react'
import { useEffect, useRef } from 'react'
import { useComposerAttachments } from '../hooks/useComposerAttachments'
import { useComposerQueuedEditMode } from '../hooks/useComposerQueuedEditMode'
import type { SendFailureDisposition } from '../hooks/useComposerSubmission'
import { useComposerSubmission } from '../hooks/useComposerSubmission'
import { useComposerVoiceControls } from '../hooks/useComposerVoiceControls'
import { useComposerProjectPath } from '../hooks/useComposerProjectPath'
import { useComposerHintOffers } from '../hooks/useMentionFileRoot'
import { useSessionScopedFilePicker } from '../hooks/useSessionScopedFilePicker'
import type { QueuedMessageEdit } from '../state/queued-message-edit-store'
import { ComposerDropZone } from './ComposerDropZone'
import { ComposerEditorArea, defaultComposerPlaceholder } from './ComposerEditorArea'
import { ComposerHeader } from './ComposerHeader'
import { ComposerHiddenFileInput } from './ComposerHiddenFileInput'
import { ComposerModeControls } from './ComposerModeControls'
import type { ComposerRunFinishing } from './ComposerSendControls'
import { useQueuedMessageEditBars } from './QueuedMessageEditBar'
import { ComposerWaggleBand } from './waggle/ComposerWaggleBand'
import { ParallelVariantTabsRow } from './waggle/ParallelVariantTabsRow'

interface ComposerProps {
  readonly sessionId?: string | null
  readonly accessControl?: ReactNode
  onSend: (payload: AgentSendPayload) => Promise<void> | void | false
  onEnqueue: (payload: AgentSendPayload) => Promise<boolean | undefined> | boolean | undefined
  onCancel: () => void
  isLoading: boolean
  /**
   * The agent ended the Run and it is finishing: a message is queued. Stop shows only while the
   * agent still works on (`stoppable`), not while the Host merely saves the Run (`settling`).
   */
  finishing?: ComposerRunFinishing
  mode?: {
    readonly disabled?: boolean
    readonly placeholder?: string
    readonly sendTitle?: string
    readonly requiresText?: boolean
    readonly clearOnSubmit?: boolean
    readonly recordHistory?: boolean
    readonly allowEnqueue?: boolean
    readonly onSendFailure?: (cause: unknown) => SendFailureDisposition
    /** Optional Cmd/Ctrl+Shift+Enter draft send that launches in the background and keeps a fresh draft. */
    readonly onSendInBackground?: (payload: AgentSendPayload) => Promise<void> | void | false
    /**
     * The Session whose queued messages this composer can edit. While one of them is being
     * edited, the composer is in edit mode: it shows the edit bar, and Enter saves the edit.
     */
    readonly queuedMessagesSessionId?: SessionId | null
    /**
     * Opens a started Parallel Waggle's Overview. The parent supplies it because it sits under the
     * Router and the composer's hooks must render without one.
     */
    readonly openParallelWaggleGroup?: (groupId: string) => void
  }
  onToast?: (message: string) => void
}

function noToast() {}

/** The composer's mode with its defaults. */
function resolveComposerMode(mode: ComposerProps['mode']) {
  return {
    disabled: mode?.disabled ?? false,
    placeholder: mode?.placeholder,
    sendTitle: mode?.sendTitle,
    requiresText: mode?.requiresText ?? false,
    clearOnSubmit: mode?.clearOnSubmit ?? true,
    recordHistory: mode?.recordHistory ?? true,
    allowEnqueue: mode?.allowEnqueue ?? true,
    onSendFailure: mode?.onSendFailure,
    onSendInBackground: mode?.onSendInBackground,
  }
}

/** Editing a queued message: the input says so, and the primary action saves. */
function withQueuedEditMode(
  resolved: ReturnType<typeof resolveComposerMode>,
  edit: QueuedMessageEdit | null,
) {
  if (!edit) return resolved
  return {
    ...resolved,
    // Opening, saving, or cancelling is in flight: hold the draft still until the Host answers.
    disabled: resolved.disabled || edit.phase !== 'editing',
    placeholder: 'Edit the queued message',
    sendTitle: 'Save edit',
  }
}

/** Once a Run ends, focus returns to the editor unless the person focused something else. */
function useFocusEditorWhenIdle(isLoading: boolean, editorRef: RefObject<LexicalEditor | null>) {
  useEffect(() => {
    const activeElement = document.activeElement
    if (!isLoading && (activeElement === null || activeElement === document.body)) {
      editorRef.current?.focus()
    }
  }, [isLoading, editorRef])
}

function runAnnouncement(isLoading: boolean, finishing: ComposerRunFinishing | undefined) {
  if (finishing) return 'Agent is finishing'
  return isLoading ? 'Agent is working' : ''
}

function composerSubmissionProps(input: {
  readonly submit: () => void
  readonly onCancel: () => void
  readonly isLoading: boolean
  readonly finishing: ComposerRunFinishing | undefined
  readonly editHere: QueuedMessageEdit | null
  readonly canSaveEdit: boolean
  readonly canSendDraft: boolean
  readonly sendTitle: string | undefined
}) {
  return {
    onSend: input.submit,
    onCancel: input.onCancel,
    isLoading: input.isLoading,
    ...(input.finishing === undefined ? {} : { finishing: input.finishing }),
    canSend: input.editHere ? input.canSaveEdit : input.canSendDraft,
    ...(input.sendTitle === undefined ? {} : { sendTitle: input.sendTitle }),
    savesEdit: input.editHere !== null,
  }
}

export function Composer({
  sessionId = null,
  accessControl,
  onSend,
  onEnqueue,
  onCancel,
  isLoading,
  finishing,
  mode,
  onToast = noToast,
}: ComposerProps) {
  const queuedEdit = useComposerQueuedEditMode(mode?.queuedMessagesSessionId ?? null, onToast)
  const editHere = queuedEdit.here
  const resolved = withQueuedEditMode(resolveComposerMode(mode), editHere)
  const editorRef = useRef<LexicalEditor | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  useSessionScopedFilePicker(sessionId, fileInputRef)
  const projectPath = useComposerProjectPath()
  const hintOffers = useComposerHintOffers()
  const attachments = useComposerAttachments({ projectPath, onToast, disabled: resolved.disabled })
  const submission = useComposerSubmission({
    onSend,
    ...(resolved.onSendInBackground ? { onSendInBackground: resolved.onSendInBackground } : {}),
    onEnqueue,
    ...(resolved.onSendFailure === undefined ? {} : { onSendFailure: resolved.onSendFailure }),
    isLoading,
    disabled: resolved.disabled,
    requiresText: resolved.requiresText,
    clearOnSubmit: resolved.clearOnSubmit,
    recordHistory: resolved.recordHistory,
    allowEnqueue: resolved.allowEnqueue,
    enqueueWaggle: queuedEdit.waitingOnEdit,
    onToast,
    openParallelWaggleGroup: mode?.openParallelWaggleGroup,
    editorRef,
    projectPath,
    attachments: attachments.attachments,
    hasPreparingTextAttachment: attachments.hasPreparingTextAttachment,
  })
  // While a queued message is being edited here (including while it opens), nothing is sent.
  function submit() {
    if (!editHere) {
      void submission.handleSubmit()
      return
    }
    if (!resolved.disabled) queuedEdit.save()
  }
  const voice = useComposerVoiceControls({
    disabled: resolved.disabled,
    editorRef,
    sendComposed: submission.sendComposed,
    submitCurrentDraft: editHere ? submit : submission.submitCurrentDraft,
    sendAfterInsert: editHere ? submit : null,
  })
  const editBars = useQueuedMessageEditBars(queuedEdit)
  useFocusEditorWhenIdle(isLoading, editorRef)

  return (
    <div className="shrink-0">
      <output aria-live="polite" className="sr-only">
        {runAnnouncement(isLoading, finishing)}
      </output>
      <ComposerHiddenFileInput
        fileInputRef={fileInputRef}
        handleAttachFiles={attachments.fileAttachment.handleAttachFiles}
      />
      <ComposerDropZone
        disabled={resolved.disabled}
        editorRef={editorRef}
        fileAttachment={attachments.fileAttachment}
      >
        <ComposerWaggleBand />
        {editBars.aboveText}
        <ComposerHeader
          attachments={attachments}
          voiceError={voice.error}
          onClearVoiceError={voice.clearError}
          onRetryVoice={voice.retryModelDownload}
        />
        <ParallelVariantTabsRow />
        <ComposerEditorArea
          onSubmit={submit}
          {...(resolved.onSendInBackground && !editHere
            ? { onSubmitInBackground: (text?: string) => void submission.handleSubmit(text, true) }
            : {})}
          {...(editHere ? { onEscape: queuedEdit.onEscape } : {})}
          disabled={resolved.disabled}
          placeholder={resolved.placeholder ?? defaultComposerPlaceholder(isLoading, hintOffers)}
          editorRef={editorRef}
          checkAndConvertPaste={attachments.checkAndConvertPaste}
          onPaste={attachments.fileAttachment.handlePaste}
        />
        <ComposerModeControls
          disabled={resolved.disabled}
          accessControl={accessControl}
          editStatus={editBars.inToolbar}
          fileInputRef={fileInputRef}
          voice={voice}
          submission={composerSubmissionProps({
            submit,
            onCancel,
            isLoading,
            finishing,
            editHere,
            canSaveEdit: queuedEdit.canSave,
            canSendDraft: submission.canSend,
            sendTitle: resolved.sendTitle,
          })}
        />
      </ComposerDropZone>
    </div>
  )
}
