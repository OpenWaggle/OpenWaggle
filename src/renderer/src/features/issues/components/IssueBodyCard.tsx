import type { IssuePageDetail } from '@shared/types/issue-page'
import { Pencil } from 'lucide-react'
import { useState } from 'react'
import { useIssueWrite } from '@/queries/issue-page-writes'
import { composerKeyDown } from '@/shared/lib/composer-keys'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import { Textarea } from '@/shared/ui/Textarea'
import { formatIssueUpdatedAt, trackerDisplayName } from '../lib/issue-presentation'
import { IssueMarkdown } from './IssueMarkdown'
import { IssueReactions } from './IssueReactions'

const BODY_ROWS = 6
const MAX_BODY_LENGTH = 65_536

const EDITOR_MODES = [
  { value: 'write', label: 'Write' },
  { value: 'preview', label: 'Preview' },
] as const

type EditorMode = (typeof EDITOR_MODES)[number]['value']

function IssueBodyEditor({
  url,
  initialBody,
  onClose,
}: {
  readonly url: string
  readonly initialBody: string
  readonly onClose: () => void
}) {
  const { write, pending } = useIssueWrite(url)
  const [body, setBody] = useState(initialBody)
  const [mode, setMode] = useState<EditorMode>('write')
  const [failure, setFailure] = useState<string | null>(null)

  async function save() {
    if (pending) return
    if (body === initialBody) {
      onClose()
      return
    }
    setFailure(null)
    const result = await write({ action: 'update', body })
    if (result.status === 'done') {
      onClose()
      return
    }
    if (result.status !== 'cancelled') setFailure(result.message)
  }

  return (
    <form
      aria-label="Edit issue description"
      className="flex min-w-0 flex-col gap-2"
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
      <div className="flex items-center justify-between gap-2">
        <SegmentedRadioGroup
          label="Description editor mode"
          options={EDITOR_MODES}
          value={mode}
          onSelect={setMode}
        />
      </div>
      {mode === 'write' ? (
        <Textarea
          aria-label="Issue description"
          rows={BODY_ROWS}
          scrollbar="visible"
          maxLength={MAX_BODY_LENGTH}
          value={body}
          readOnly={pending}
          placeholder="Add a description…"
          onChange={(event) => setBody(event.target.value)}
        />
      ) : (
        <div className="min-h-28 rounded-lg border border-border bg-bg p-3">
          {body.trim() === '' ? (
            <p className="text-xs text-text-tertiary">Nothing to preview.</p>
          ) : (
            <IssueMarkdown className="max-w-none">{body}</IssueMarkdown>
          )}
        </div>
      )}
      {failure === null ? null : (
        <p role="alert" className="text-xs text-error-text">
          {failure}
        </p>
      )}
      <div className="flex items-center justify-end gap-1.5">
        <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="xs" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  )
}

export function IssueBodyCard({ page }: { readonly page: IssuePageDetail }) {
  const [editing, setEditing] = useState(false)
  const { detail, capabilities, permissions } = page
  const canEdit = capabilities.edit && (permissions?.canEdit ?? true)
  const created = formatIssueUpdatedAt(detail.createdAt)

  return (
    <article
      aria-label="Issue description"
      className="rounded-lg border border-border bg-bg-card p-4"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2 text-xs text-text-tertiary">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium text-text-primary">
            {detail.author?.login ?? 'Unknown author'}
          </span>
          {created === null ? null : (
            <time dateTime={created.iso} title={created.title}>
              {formatCompactRelativeTime(created.time)}
            </time>
          )}
        </div>
        {canEdit && !editing ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Edit description"
            title="Edit description"
            onClick={() => setEditing(true)}
          >
            <Pencil className="size-3.5" aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      {editing ? (
        <IssueBodyEditor
          url={detail.url}
          initialBody={detail.body}
          onClose={() => setEditing(false)}
        />
      ) : detail.body.trim() === '' ? (
        <p className="text-sm text-text-tertiary italic">No description provided.</p>
      ) : (
        <IssueMarkdown
          className="max-w-none"
          imageSubject={{
            url: detail.url,
            site: trackerDisplayName(detail.tracker),
            subjectId: null,
            readable: capabilities.images,
          }}
        >
          {detail.body}
        </IssueMarkdown>
      )}

      {!editing ? (
        <div className="mt-3">
          <IssueReactions
            url={detail.url}
            reactions={detail.reactions}
            canReact={capabilities.reactions}
          />
        </div>
      ) : null}
    </article>
  )
}
