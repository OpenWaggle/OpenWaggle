import { useId, useState } from 'react'
import { useIssueWrite } from '@/queries/issue-page-writes'
import { composerKeyDown } from '@/shared/lib/composer-keys'
import { Button } from '@/shared/ui/Button'
import { MarkdownDocument } from '@/shared/ui/MarkdownDocument'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import { Textarea } from '@/shared/ui/Textarea'

const COMPOSER_ROWS = 3
const MAX_COMMENT_LENGTH = 65_536

const COMPOSER_MODES = [
  { value: 'write', label: 'Write' },
  { value: 'preview', label: 'Preview' },
] as const

type ComposerMode = (typeof COMPOSER_MODES)[number]['value']

export function IssueCommentComposer({ url }: { readonly url: string }) {
  const { write, pending } = useIssueWrite(url)
  const [body, setBody] = useState('')
  const [mode, setMode] = useState<ComposerMode>('write')
  const [failure, setFailure] = useState<string | null>(null)
  const errorId = useId()

  async function submit() {
    const trimmed = body.trim()
    if (trimmed === '' || pending) return
    setFailure(null)
    const result = await write({ action: 'comment', body: trimmed })
    if (result.status === 'done') {
      setBody('')
      setMode('write')
      return
    }
    if (result.status !== 'cancelled') setFailure(result.message)
  }

  return (
    <form
      aria-label="Add a comment"
      className="flex flex-col gap-2 rounded-lg border border-border bg-bg-card p-3.5"
      onKeyDown={composerKeyDown({ save: () => void submit() })}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-text-secondary">Add a comment</span>
        <SegmentedRadioGroup
          label="Comment editor mode"
          options={COMPOSER_MODES}
          value={mode}
          onSelect={setMode}
        />
      </div>
      {mode === 'write' ? (
        <Textarea
          aria-label="Write a comment"
          aria-invalid={failure !== null || undefined}
          aria-describedby={failure === null ? undefined : errorId}
          rows={COMPOSER_ROWS}
          scrollbar="visible"
          maxLength={MAX_COMMENT_LENGTH}
          placeholder="Leave a comment… (Ctrl/Cmd+Enter to send)"
          value={body}
          readOnly={pending}
          onChange={(event) => setBody(event.target.value)}
        />
      ) : (
        <div className="min-h-20 rounded-lg border border-border bg-bg p-3">
          {body.trim() === '' ? (
            <p className="text-xs text-text-tertiary">Nothing to preview.</p>
          ) : (
            <MarkdownDocument className="max-w-none">{body}</MarkdownDocument>
          )}
        </div>
      )}
      {failure === null ? null : (
        <p id={errorId} role="alert" className="text-xs text-error-text">
          {failure}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" size="xs" disabled={pending || body.trim() === ''}>
          {pending ? 'Commenting…' : 'Comment'}
        </Button>
      </div>
    </form>
  )
}
