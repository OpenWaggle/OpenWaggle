import type { IssueLinkedSession, IssuePageDetail } from '@shared/types/issue-page'
import { ArrowLeft, PanelLeftClose, PanelLeftOpen, Pencil } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useIssueWrite } from '@/queries/issue-page-writes'
import { cn } from '@/shared/lib/cn'
import { composerKeyDown } from '@/shared/lib/composer-keys'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import { formatIssueUpdatedAt, issueNumberText, issueStateVisual } from '../lib/issue-presentation'
import { IssueDetailActions } from './IssueDetailActions'
import { IssueMetadataStrip } from './IssueDetailMetadata'

const MAX_TITLE_LENGTH = 1024

/** "4h ago", or "just now" where the compact form is "now". */
function ago(time: number) {
  const compact = formatCompactRelativeTime(time)
  return compact === 'now' ? 'just now' : `${compact} ago`
}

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
  const opened = formatIssueUpdatedAt(detail.createdAt)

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

      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-tertiary">
        <span
          className={cn(
            'inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium',
            state.badgeTone,
          )}
        >
          <state.Icon aria-hidden="true" className="size-3" />
          {state.label}
        </span>
        {detail.author === null ? null : <span>{detail.author.login} opened this</span>}
        {opened === null ? null : (
          <time dateTime={opened.iso} title={opened.title}>
            {ago(opened.time)}
          </time>
        )}
        <span className="min-w-0 truncate" title={detail.repository}>
          in {detail.repository}
        </span>
        {updated === null ? null : (
          <time dateTime={updated.iso} title={updated.title}>
            updated {formatCompactRelativeTime(updated.time)}
          </time>
        )}
      </div>

      <IssueDetailActions page={page} linked={linked} />
      <IssueMetadataStrip page={page} linked={linked} />
    </header>
  )
}
