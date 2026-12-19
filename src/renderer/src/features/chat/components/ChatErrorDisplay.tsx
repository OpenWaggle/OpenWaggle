import {
  type AgentErrorInfo,
  classifyErrorMessage,
  isAgentErrorCode,
  makeErrorInfo,
} from '@shared/types/errors'
import {
  AlertCircle,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderOpen,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react'
import { useState } from 'react'
import {
  clearLastAgentErrorInfo,
  getLastAgentErrorInfo,
} from '@/features/chat/lib/agent-error-store'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'
import { PlainTextBlock } from '@/shared/ui/PlainTextBlock'
import { useUIStore } from '@/shell/ui-store'
import { useChatDisplayTextFormatter } from './ChatDisplayPathContext'

const logger = createRendererLogger('chat')

const DELAY_MS = 2000

function formatErrorDetails(error: Error, info: AgentErrorInfo) {
  const detailLines = [`Raw: ${info.message}`]
  if (info.code !== 'unknown') {
    detailLines.push(`Code: ${info.code}`)
  }

  const stackIsRendererCreatedTransportError = error.stack?.startsWith(`Error: ${info.message}`)
  if (error.stack && error.stack !== error.message && !stackIsRendererCreatedTransportError) {
    detailLines.push('', error.stack)
  }

  return detailLines.join('\n')
}

interface ChatErrorDisplayProps {
  error: Error
  lastUserMessage: string | null
  dismissedError: string | null
  sessionId: string | null
  onDismiss: (message: string) => void
  onOpenSettings?: () => void
  onRetry?: (content: string) => void
}

function resolveErrorInfo(error: Error, sessionId: string | null) {
  // A card rebuilt from a failed reply carries the code its full raw text classifies as, which a
  // cut detail could lose (`durable-turn-failure.ts`).
  if (typeof error.cause === 'string' && isAgentErrorCode(error.cause)) {
    return makeErrorInfo(error.cause, error.message)
  }
  if (sessionId) {
    const stored = getLastAgentErrorInfo(sessionId)
    if (stored) return stored
  }
  return classifyErrorMessage(error.message)
}

interface ChatErrorActionsProps {
  readonly info: AgentErrorInfo
  readonly isAuthError: boolean
  readonly copy: { readonly copied: boolean; readonly onCopy: () => void }
  readonly retry: {
    readonly lastUserMessage: string | null
    readonly onRetry?: (content: string) => void
    readonly onDismiss: () => void
  }
  readonly onOpenSettings?: () => void
  readonly onDismiss: () => void
  readonly onReport: () => void
}

function ChatErrorActions({
  info,
  isAuthError,
  copy,
  retry,
  onOpenSettings,
  onDismiss,
  onReport,
}: ChatErrorActionsProps) {
  return (
    <div className="flex flex-wrap gap-2 mt-2">
      {isAuthError && onOpenSettings && (
        <Button variant="accent" onClick={onOpenSettings}>
          <Settings className="size-3" />
          Open Settings
        </Button>
      )}
      {info.retryable && retry.lastUserMessage && retry.onRetry && (
        <Button
          variant="danger"
          onClick={() => {
            retry.onDismiss()
            retry.onRetry?.(retry.lastUserMessage ?? '')
          }}
        >
          <RefreshCw className="size-3" />
          Retry
        </Button>
      )}
      <Button variant="subtle" onClick={copy.onCopy}>
        {copy.copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        {copy.copied ? 'Copied' : 'Copy'}
      </Button>
      {!isAuthError && (
        <Button variant="subtle" onClick={onReport}>
          <Bug className="size-3" />
          Report
        </Button>
      )}
      {!isAuthError && <OpenLogsButton />}
      <Button variant="subtle" onClick={onDismiss}>
        <X className="size-3" />
        Dismiss
      </Button>
    </div>
  )
}

function OpenLogsButton() {
  return (
    <Button
      variant="subtle"
      onClick={() => {
        api.openLogsDir().catch((err: unknown) => {
          logger.warn('Failed to open logs directory', { error: String(err) })
        })
      }}
    >
      <FolderOpen className="size-3" />
      Open Logs
    </Button>
  )
}

export function ChatErrorDisplay({
  error,
  lastUserMessage,
  dismissedError,
  sessionId,
  onDismiss,
  onOpenSettings,
  onRetry,
}: ChatErrorDisplayProps) {
  const openFeedbackModal = useUIStore((s) => s.openFeedbackModal)
  const [copied, setCopied] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const formatPaths = useChatDisplayTextFormatter()

  if (dismissedError === error.message) return null

  const info = resolveErrorInfo(error, sessionId)
  // This message tells the user which folder to fix; shortening its path would hide that.
  const formatDisplayText =
    info.code === 'worktree-preparation-mismatch' ? (text: string) => text : formatPaths
  const isAuthError = info.code === 'api-key-invalid' || info.code === 'session-expired'
  const details = formatErrorDetails(error, info)
  const displayUserMessage = formatDisplayText(info.userMessage)
  const displayProviderMessage = formatDisplayText(info.providerMessage ?? '')
  const displaySuggestion = formatDisplayText(info.suggestion ?? '')
  const displayDetails = formatDisplayText(details)

  function handleCopy() {
    const text = `${info.userMessage}${info.providerMessage ? `\n${info.providerMessage}` : ''}${info.suggestion ? `\n${info.suggestion}` : ''}\n\nRaw: ${info.message}`
    api.copyToClipboard(text)
    setCopied(true)
    setTimeout(() => setCopied(false), DELAY_MS)
  }

  function handleDismiss() {
    if (sessionId) clearLastAgentErrorInfo(sessionId)
    onDismiss(error.message)
  }

  return (
    <div className="my-3 rounded-xl border border-error/25 bg-error/6 px-4 py-3">
      <div className="flex items-start gap-3">
        <AlertCircle className="size-4 shrink-0 text-error mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="text-sm text-error-text">{displayUserMessage}</p>
          {displayProviderMessage && (
            <p className="text-sm text-text-secondary mt-1 whitespace-pre-line break-words">
              {displayProviderMessage}
            </p>
          )}
          {displaySuggestion && (
            <p className="text-sm text-text-tertiary mt-1">{displaySuggestion}</p>
          )}
          {details && (
            <div className="mt-1.5">
              <Button variant="ghost" size="xs" onClick={() => setShowDetails(!showDetails)}>
                {showDetails ? (
                  <ChevronDown className="size-3" />
                ) : (
                  <ChevronRight className="size-3" />
                )}
                Show details
              </Button>
              {showDetails && (
                <PlainTextBlock
                  reason="error"
                  className="mt-1.5 max-h-40 bg-bg/50 text-text-tertiary break-all"
                >
                  {displayDetails}
                </PlainTextBlock>
              )}
            </div>
          )}
          <ChatErrorActions
            info={info}
            isAuthError={isAuthError}
            copy={{ copied, onCopy: handleCopy }}
            retry={{
              lastUserMessage,
              ...(onRetry === undefined ? {} : { onRetry }),
              onDismiss: handleDismiss,
            }}
            {...(onOpenSettings === undefined ? {} : { onOpenSettings })}
            onDismiss={handleDismiss}
            onReport={() => openFeedbackModal(info)}
          />
        </div>
      </div>
    </div>
  )
}
