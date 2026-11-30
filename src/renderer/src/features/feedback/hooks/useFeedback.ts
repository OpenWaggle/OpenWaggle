import { match } from '@diegogbrisa/ts-match'
import type { AgentErrorInfo } from '@shared/types/errors'
import type { FeedbackCategory, FeedbackPayload, GhCliStatus } from '@shared/types/feedback'
import { useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { useUIStore } from '@/shell/ui-store'

const logger = createRendererLogger('feedback')

const GH_NEW_ISSUE_URL = 'https://github.com/OpenWaggle/OpenWaggle/issues/new'
const PREVIEW_REBUILD_DELAY_MS = 250

export interface UseFeedbackReturn {
  // State
  ghStatus: GhCliStatus | null
  submitting: boolean
  error: string | null
  cooldownActive: boolean

  // Form fields
  title: string
  setTitle: (value: string) => void
  description: string
  setDescription: (value: string) => void
  category: FeedbackCategory
  setCategory: (value: FeedbackCategory) => void
  includeSystemInfo: boolean
  setIncludeSystemInfo: (value: boolean) => void
  includeLogs: boolean
  setIncludeLogs: (value: boolean) => void
  includeErrorContext: boolean
  setIncludeErrorContext: (value: boolean) => void
  includeLastMessage: boolean
  setIncludeLastMessage: (value: boolean) => void
  includeModelInfo: boolean
  setIncludeModelInfo: (value: boolean) => void
  /** Whether the report preview is shown, and the report exactly as it would be sent. */
  previewOpen: boolean
  preview: string | null
  togglePreview: () => void

  // Actions
  submit: () => Promise<void>
  copyAndOpen: () => Promise<void>
}

type FeedbackForm = Pick<
  FeedbackPayload,
  | 'title'
  | 'description'
  | 'category'
  | 'includeSystemInfo'
  | 'includeLogs'
  | 'includeErrorContext'
  | 'includeLastMessage'
  | 'includeModelInfo'
>

interface FeedbackContext {
  readonly errorContext: AgentErrorInfo | null
  readonly lastUserMessage: string | null
  readonly activeModel: string | null
  readonly activeProvider: string | null
}

function feedbackPayload(form: FeedbackForm, context: FeedbackContext) {
  const payload: FeedbackPayload = {
    ...form,
    ...(context.lastUserMessage === null ? {} : { lastUserMessage: context.lastUserMessage }),
    ...(context.errorContext === null ? {} : { lastErrorContext: context.errorContext }),
    ...(context.activeModel === null ? {} : { activeModel: context.activeModel }),
    ...(context.activeProvider === null ? {} : { activeProvider: context.activeProvider }),
  }
  return payload
}

export function useFeedback(
  errorContext: AgentErrorInfo | null,
  lastUserMessage: string | null,
  activeModel: string | null,
  activeProvider: string | null,
) {
  const showPersistentToast = useUIStore((s) => s.showPersistentToast)
  const showToast = useUIStore((s) => s.showToast)
  const closeFeedbackModal = useUIStore((s) => s.closeFeedbackModal)
  const cooldownActive = useUIStore((s) => s.feedbackCooldownActive)
  const startFeedbackCooldown = useUIStore((s) => s.startFeedbackCooldown)

  const [ghStatus, setGhStatus] = useState<GhCliStatus | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Form fields
  const [title, setTitle] = useState(() => (errorContext ? errorContext.userMessage : ''))
  // The error itself goes in the report's Error Context section; the description is for what only
  // the person knows, so it starts empty (#442 and #504 arrived with the raw error as their text).
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState<FeedbackCategory>('bug')
  const [includeSystemInfo, setIncludeSystemInfo] = useState(true)
  const [includeLogs, setIncludeLogs] = useState(true)
  const [includeErrorContext, setIncludeErrorContext] = useState(!!errorContext)
  const [includeLastMessage, setIncludeLastMessage] = useState(false)
  const [includeModelInfo, setIncludeModelInfo] = useState(true)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)

  useEffect(() => {
    const loadStatus = async () => {
      const gh = await api.checkGhCli()
      setGhStatus(gh)
    }
    loadStatus().catch((err: unknown) => {
      logger.warn('Failed to load gh CLI status', { error: String(err) })
    })
  }, [])

  function togglePreview() {
    setPreviewOpen((open) => !open)
  }

  const form: FeedbackForm = {
    title,
    description,
    category,
    includeSystemInfo,
    includeLogs,
    includeErrorContext,
    includeLastMessage,
    includeModelInfo,
  }
  const context: FeedbackContext = { errorContext, lastUserMessage, activeModel, activeProvider }

  function buildPayload() {
    return feedbackPayload(form, context)
  }

  // The preview is the report exactly as it would be sent, rebuilt whenever what it includes
  // changes. Typing waits for a pause, since every build reads the logs again.
  useEffect(() => {
    if (!previewOpen) return
    let current = true
    const timer = setTimeout(() => {
      const payload = feedbackPayload(
        {
          title,
          description,
          category,
          includeSystemInfo,
          includeLogs,
          includeErrorContext,
          includeLastMessage,
          includeModelInfo,
        },
        { errorContext, lastUserMessage, activeModel, activeProvider },
      )
      api.generateFeedbackMarkdown(payload).then(
        (markdown) => {
          if (current) setPreview(markdown)
        },
        (err: unknown) => {
          if (current) setPreview(ipcFailureMessage(err, 'The preview could not be built.'))
        },
      )
    }, PREVIEW_REBUILD_DELAY_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [
    previewOpen,
    title,
    description,
    category,
    includeSystemInfo,
    includeLogs,
    includeErrorContext,
    includeLastMessage,
    includeModelInfo,
    lastUserMessage,
    errorContext,
    activeModel,
    activeProvider,
  ])

  async function submit() {
    if (cooldownActive || submitting) return
    setError(null)
    setSubmitting(true)

    try {
      await match
        .promise(api.submitFeedback(buildPayload()))
        .with({ success: true }, (result) => {
          showPersistentToast({
            message: 'Issue created successfully',
            variant: 'success',
            persistent: true,
            ...(result.issueUrl
              ? { action: { label: 'View on GitHub', url: result.issueUrl } }
              : {}),
          })
          closeFeedbackModal()
          startFeedbackCooldown()
        })
        .with({ success: false }, (result) => setError(result.error ?? 'Failed to create issue.'))
        .exhaustive()
    } catch (err) {
      setError(ipcFailureMessage(err, 'An unexpected error occurred.'))
    } finally {
      setSubmitting(false)
    }
  }

  async function copyAndOpen() {
    setError(null)
    try {
      const markdown = await api.generateFeedbackMarkdown(buildPayload())
      api.copyToClipboard(markdown)
      await api.openExternal(GH_NEW_ISSUE_URL)
      showToast('Issue body copied to clipboard')
      closeFeedbackModal()
    } catch (err) {
      setError(ipcFailureMessage(err, 'Failed to copy feedback.'))
    }
  }

  return {
    ghStatus,
    submitting,
    error,
    cooldownActive,
    title,
    setTitle,
    description,
    setDescription,
    category,
    setCategory,
    includeSystemInfo,
    setIncludeSystemInfo,
    includeLogs,
    setIncludeLogs,
    includeErrorContext,
    setIncludeErrorContext,
    includeLastMessage,
    setIncludeLastMessage,
    includeModelInfo,
    setIncludeModelInfo,
    previewOpen,
    preview,
    togglePreview,
    submit,
    copyAndOpen,
  }
}
