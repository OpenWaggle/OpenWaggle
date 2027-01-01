import type { IssueLinkedSession, IssuePageDetail } from '@shared/types/issue-page'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  RefreshCw,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { refreshIssuesPage } from '@/queries/issue-page'
import { useIssueWrite } from '@/queries/issue-page-writes'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { composerKeyDown } from '@/shared/lib/composer-keys'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import { openWorkspaceWebLink } from '@/shell/open-workspace-web-link'
import { useUIStore } from '@/shell/ui-store'
import {
  formatIssueUpdatedAt,
  httpsUrlOrNull,
  issueNumberText,
  issueStateVisual,
  trackerDisplayName,
} from '../lib/issue-presentation'
import { IssueMetadataStrip, IssueStateAction } from './IssueDetailMetadata'

const COPIED_RESET_MS = 2000
const MAX_TITLE_LENGTH = 1024

function IssueTitleEditForm({
  url,
  initialTitle,
  onClose,
}: {
  readonly url: string
  readonly initialTitle: string
  readonly onClose: () => void
}) {
  const { write, pending } = useIssueWrite(url)
  const [title, setTitle] = useState(initialTitle)
  const [failure, setFailure] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  async function save() {
    const trimmed = title.trim()
    if (trimmed === '' || pending) return
    if (trimmed === initialTitle) {
      onClose()
      return
    }
    setFailure(null)
    const result = await write({ action: 'update', title: trimmed })
    if (result.status === 'done') {
      onClose()
      return
    }
    if (result.status !== 'cancelled') setFailure(result.message)
  }

  return (
    <form
      className="flex min-w-0 flex-1 flex-col gap-1.5"
      onKeyDown={composerKeyDown({
        save: () => void save(),
        cancel: () => {
          if (!pending) onClose()
        },
      })}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <TextInput
          ref={inputRef}
          aria-label="Issue title"
          inputSize="sm"
          value={title}
          maxLength={MAX_TITLE_LENGTH}
          readOnly={pending}
          onChange={(event) => setTitle(event.target.value)}
          className="min-w-0 flex-1 basis-56"
        />
        <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="xs" disabled={pending || title.trim() === ''}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </div>
      {failure === null ? null : (
        <p role="alert" className="text-xs text-error-text">
          {failure}
        </p>
      )}
    </form>
  )
}

function IssueHeaderToolbar({ page }: { readonly page: IssuePageDetail }) {
  const queryClient = useQueryClient()
  const showToast = useUIStore((state) => state.showToast)
  const [copied, setCopied] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const { spinning, trigger } = useRefreshFeedback(refreshing)
  const { detail } = page
  const site = trackerDisplayName(detail.tracker)

  const safeExternalUrl = httpsUrlOrNull(detail.url)

  function copyLink() {
    api.copyToClipboard(detail.url)
    setCopied(true)
    window.setTimeout(() => setCopied(false), COPIED_RESET_MS)
  }

  function openExternal() {
    if (safeExternalUrl === null) {
      showToast('This issue link is not a valid https URL.', 'error')
      return
    }
    void openWorkspaceWebLink('', safeExternalUrl).catch((cause: unknown) => {
      showToast(ipcFailureMessage(cause, 'Could not open this link.'), 'error')
    })
  }

  async function refresh() {
    if (refreshing) return
    trigger()
    setRefreshing(true)
    try {
      await refreshIssuesPage(queryClient, detail.url)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={copied ? 'Link copied' : 'Copy link'}
        title={copied ? 'Link copied' : 'Copy link'}
        onClick={copyLink}
      >
        {copied ? (
          <Check className="size-3.5 text-success" aria-hidden="true" />
        ) : (
          <Copy className="size-3.5" aria-hidden="true" />
        )}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={safeExternalUrl === null}
        aria-label={`Open on ${site}`}
        title={`Open on ${site}`}
        onClick={openExternal}
      >
        <ExternalLink className="size-3.5" aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Refresh issue"
        title="Refresh issue"
        aria-busy={refreshing}
        onClick={() => void refresh()}
      >
        <RefreshCw
          className={cn('size-3.5', spinning && REFRESH_ICON_SPIN_CLASS)}
          aria-hidden="true"
        />
      </Button>
      <IssueStateAction page={page} />
    </div>
  )
}

export function IssueDetailHeader({
  page,
  linked,
  listHidden,
  onClose,
  onToggleList,
}: {
  readonly page: IssuePageDetail
  readonly linked: readonly IssueLinkedSession[]
  readonly listHidden: boolean
  readonly onClose: () => void
  readonly onToggleList: (() => void) | null
}) {
  const [editingTitle, setEditingTitle] = useState(false)
  const { detail, capabilities, permissions } = page
  const state = issueStateVisual(detail.state, detail.stateReason)
  const canEdit = capabilities.edit && (permissions?.canEdit ?? true)
  const updated = formatIssueUpdatedAt(detail.updatedAt)

  return (
    <header className="shrink-0 border-b border-border px-4 pt-3 pb-3">
      <div className="flex min-w-0 items-start gap-2">
        {onToggleList === null ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Back to issues"
            title="Back to issues"
            onClick={onClose}
            className="mt-0.5 shrink-0"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={listHidden ? 'Show issues list' : 'Hide issues list'}
            title={listHidden ? 'Show issues list' : 'Hide issues list'}
            onClick={onToggleList}
            className="mt-0.5 shrink-0"
          >
            {listHidden ? (
              <PanelLeftOpen className="size-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="size-4" aria-hidden="true" />
            )}
          </Button>
        )}

        {editingTitle ? (
          <IssueTitleEditForm
            url={detail.url}
            initialTitle={detail.title}
            onClose={() => setEditingTitle(false)}
          />
        ) : (
          <div className="flex min-w-0 flex-1 items-start gap-1.5">
            <h2 className="min-w-0 flex-1 text-base/6 font-semibold break-words text-text-primary">
              {detail.title}{' '}
              <span className="font-normal text-text-tertiary tabular-nums">
                {issueNumberText(detail.number)}
              </span>
            </h2>
            {canEdit ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Edit title"
                title="Edit title"
                onClick={() => setEditingTitle(true)}
                className="mt-0.5 shrink-0"
              >
                <Pencil className="size-3.5" aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        )}
      </div>

      <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-tertiary">
          <span
            className={cn(
              'inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium',
              state.badgeTone,
            )}
          >
            <state.Icon aria-hidden="true" className="size-3" />
            {state.label}
          </span>
          <span className="min-w-0 truncate text-text-secondary" title={detail.repository}>
            {detail.repository}
          </span>
          {detail.author === null ? null : <span>opened by {detail.author.login}</span>}
          {updated === null ? null : (
            <time dateTime={updated.iso} title={updated.title}>
              updated {formatCompactRelativeTime(updated.time)}
            </time>
          )}
        </div>

        <IssueHeaderToolbar page={page} />
      </div>

      <IssueMetadataStrip page={page} linked={linked} />
    </header>
  )
}
