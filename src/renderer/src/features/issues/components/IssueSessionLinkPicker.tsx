import { SessionId } from '@shared/types/brand'
import type { IssueLinkedSession } from '@shared/types/issue-page'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { Check, Link2, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useIssueLinkActions } from '@/queries/issue-page-writes'
import { issuePageKeys } from '@/queries/issue-page-keys'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { TextInput } from '@/shared/ui/TextInput'

const SESSION_CHOICES_LIMIT = 40

interface SessionOption {
  readonly sessionId: SessionId
  readonly title: string
}

async function fetchSessionChoices(projectPath: string | null, searchText: string) {
  const response = await api.querySessionControl({
    contractVersion: SESSION_QUERY_CONTRACT_VERSION,
    requestId: crypto.randomUUID(),
    query: {
      operation: 'list',
      archived: false,
      ...(projectPath === null ? {} : { projectPath }),
      limit: SESSION_CHOICES_LIMIT,
      ...(searchText === '' ? {} : { searchText }),
    },
  })
  if (response.outcome.operation !== 'list' || !('sessions' in response.outcome)) {
    throw new Error('Could not read Sessions.')
  }
  return response.outcome.sessions.map((session) => {
    const option: SessionOption = {
      sessionId: SessionId(session.sessionId),
      title: session.title,
    }
    return option
  })
}

function SessionLinkOptions({
  url,
  projectPath,
  linkedIds,
}: {
  readonly url: string
  readonly projectPath: string | null
  readonly linkedIds: ReadonlySet<string>
}) {
  const [search, setSearch] = useState('')
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const { link, unlink } = useIssueLinkActions()
  const trimmed = search.trim()

  const query = useQuery(
    queryOptions({
      queryKey: issuePageKeys.sessionLinkChoices(projectPath ?? '*', trimmed),
      queryFn: () => fetchSessionChoices(projectPath, trimmed),
      staleTime: 0,
    }),
  )

  async function toggleSession(option: SessionOption) {
    const id = String(option.sessionId)
    if (pendingId !== null) return
    setPendingId(id)
    setFailure(null)
    try {
      if (linkedIds.has(id)) {
        await unlink(option.sessionId, url)
      } else {
        const result = await link(option.sessionId, url)
        if (result.status === 'refused') setFailure(result.message)
      }
    } finally {
      setPendingId(null)
    }
  }

  const options = query.data ?? []

  return (
    <div className="flex max-h-80 w-72 max-w-full flex-col">
      <div className="shrink-0 border-b border-border-light p-1.5">
        <TextInput
          inputSize="sm"
          aria-label="Search sessions"
          placeholder="Search sessions"
          value={search}
          spellCheck={false}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {query.isPending ? (
          <output aria-live="polite" className="block px-2 py-2 text-xs text-text-tertiary">
            Loading sessions…
          </output>
        ) : null}
        {query.isError ? (
          <p className="px-2 py-2 text-xs text-error-text">Could not load sessions.</p>
        ) : null}
        {!query.isPending && !query.isError && options.length === 0 ? (
          <p className="px-2 py-2 text-xs text-text-tertiary">
            {trimmed === '' ? 'No sessions found.' : `No session matches “${trimmed}”.`}
          </p>
        ) : null}
        <ul aria-label="Sessions">
          {options.map((option) => {
            const id = String(option.sessionId)
            const linked = linkedIds.has(id)
            const busy = pendingId === id
            return (
              <li key={id}>
                <Button
                  variant="unstyled"
                  aria-busy={busy || undefined}
                  title={option.title}
                  onClick={() => void toggleSession(option)}
                  className={cn(
                    'flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
                    busy && 'cursor-progress',
                  )}
                >
                  <Check
                    aria-hidden="true"
                    className={cn('size-3.5 shrink-0 text-accent', !linked && 'invisible')}
                  />
                  <span className="min-w-0 flex-1 truncate">{option.title}</span>
                  {busy ? (
                    <Loader2
                      aria-hidden="true"
                      className="size-3.5 shrink-0 animate-spin text-text-tertiary motion-reduce:animate-none"
                    />
                  ) : (
                    <span className="shrink-0 text-text-tertiary">
                      {linked ? 'Unlink' : 'Link'}
                    </span>
                  )}
                </Button>
              </li>
            )
          })}
        </ul>
      </div>
      {failure === null ? null : (
        <p
          role="alert"
          className="shrink-0 border-t border-border-light px-2.5 py-2 text-xs break-words text-error-text"
        >
          {failure}
        </p>
      )}
    </div>
  )
}

export function IssueSessionLinkPicker({
  url,
  projectPath,
  linked,
}: {
  readonly url: string
  readonly projectPath: string | null
  readonly linked: readonly IssueLinkedSession[]
}) {
  const [open, setOpen] = useState(false)
  const linkedIds = new Set(linked.map((session) => String(session.sessionId)))
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="dialog"
      escapeClipping
      ariaLabel="Link to a session"
      trigger={
        <Button
          variant="ghost"
          size="xs"
          leftIcon={<Link2 aria-hidden="true" className="size-3" />}
          onClick={() => setOpen(!open)}
          className="h-6 px-1.5 text-xs"
        >
          Link session
        </Button>
      }
    >
      {open ? (
        <SessionLinkOptions url={url} projectPath={projectPath} linkedIds={linkedIds} />
      ) : null}
    </Popover>
  )
}
