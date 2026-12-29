import { useQueryClient } from '@tanstack/react-query'
import { Check, Loader2 } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { useLinkedChangeRequestActions } from '@/queries/linked-change-requests'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { useLinkedSession } from '../hooks/use-linked-session'
import { useSessionLinkPages } from '../hooks/use-session-link-pages'
import { type SessionLinkChoice, sessionLinkChoices } from '../model/session-link-choices'
import { moveBetweenFields, PickerNote, PickerPanel, PickerSkeleton } from './picker-parts'

/*
 * "Link to session…" on the Pull requests page (story 21): the Sessions of the request's project,
 * newest first and searchable, read from the Host a page at a time. Each is linked to the request
 * with a press, or unlinked when it already links it. A link is the person's own (source `person`), through the same call as the Summary's
 * link form; linking restores a link the person removed before. The picker stays open, as the
 * page's label and reviewer pickers do, so the row says what changed.
 */

/** Whether the page offers it: only a request whose repository is a project here has Sessions. */
export function offersSessionLink(projectPath: string | null) {
  return projectPath !== null
}

function ChoiceRow({
  url,
  choice,
  onFailure,
}: {
  readonly url: string
  readonly choice: SessionLinkChoice
  readonly onFailure: (message: string | null) => void
}) {
  const actions = useLinkedChangeRequestActions(choice.sessionId)
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const change = async () => {
    if (pending) return
    setPending(true)
    onFailure(null)
    try {
      const result = choice.linked ? await actions.unlink({ url }) : await actions.link({ url })
      if (result.status === 'failed' || result.status === 'refused') onFailure(result.message)
      // The rows read who links the request again; the Host's event would, a moment later.
      await queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.linkedSessionsRoot })
    } finally {
      setPending(false)
    }
  }
  const action = choice.linked ? 'Unlink' : 'Link'
  return (
    <li>
      <Button
        variant="unstyled"
        data-picker-row
        aria-busy={pending ? true : undefined}
        title={choice.title}
        className={cn(
          'flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
          pending && 'cursor-progress',
        )}
        onKeyDown={moveBetweenFields}
        onClick={() => void change()}
      >
        <Check
          className={cn('size-3.5 shrink-0 text-accent', !choice.linked && 'invisible')}
          aria-hidden="true"
        />
        {/* No aria-label: the row's name is its visible text, the title then what a press does. */}
        <span className="min-w-0 flex-1 truncate">{choice.title}</span>{' '}
        {pending ? (
          <Loader2
            className="size-3.5 shrink-0 animate-spin text-text-tertiary motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : (
          <span className="shrink-0 text-text-tertiary">{action}</span>
        )}
      </Button>
    </li>
  )
}

/** The empty state, said only once the Host has answered for the typed text and has no more. */
function emptyNote(typed: string) {
  return typed === '' ? 'This project has no Sessions yet.' : `No Session matches “${typed}”.`
}

/** A row after the Sessions: more of them, or a read that failed and can be tried again. */
function PickerRowButton({
  busy,
  onPress,
  children,
}: {
  readonly busy: boolean
  readonly onPress: () => void
  readonly children: ReactNode
}) {
  return (
    <Button
      variant="unstyled"
      data-picker-row
      aria-busy={busy ? true : undefined}
      className={cn(
        'flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
        busy && 'cursor-progress',
      )}
      onKeyDown={moveBetweenFields}
      onClick={() => {
        if (!busy) onPress()
      }}
    >
      <span className="min-w-0 flex-1">{children}</span>
      {busy ? (
        <Loader2
          className="size-3.5 shrink-0 animate-spin text-text-tertiary motion-reduce:animate-none"
          aria-hidden="true"
        />
      ) : null}
    </Button>
  )
}

type SessionLinkPages = ReturnType<typeof useSessionLinkPages>

/**
 * "Load more sessions", which then puts focus on the first Session it added: its own row goes
 * once the last page is in. A page that adds none leaves focus on the last row.
 */
function useLoadMoreFocus(
  list: RefObject<HTMLUListElement | null>,
  pages: SessionLinkPages,
  hostRows: number,
) {
  const wanted = useRef<{ readonly row: number; readonly found: number } | null>(null)
  useEffect(() => {
    const target = wanted.current
    if (target === null || pages.loadingMore) return
    if (pages.found.length === target.found && pages.hasMore) return
    wanted.current = null
    const rows = list.current?.querySelectorAll<HTMLElement>('[data-picker-row]') ?? []
    rows[Math.min(target.row, rows.length - 1)]?.focus()
  })
  return () => {
    wanted.current = { row: hostRows, found: pages.found.length }
    void pages.loadMore()
  }
}

function SessionChoices({
  url,
  projectPath,
}: {
  readonly url: string
  readonly projectPath: string
}) {
  const [typed, setTyped] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const pages = useSessionLinkPages(projectPath, typed)
  const linked = useLinkedSession(url).sessions
  const choices = sessionLinkChoices({ projectPath, found: pages.found, linked, typed })
  const list = useRef<HTMLUListElement>(null)
  const loadMore = useLoadMoreFocus(list, pages, choices.filter((choice) => choice.fromHost).length)
  const readFailure = pages.failed ? 'OpenWaggle could not read this project’s Sessions.' : null
  return (
    <PickerPanel
      filter={{ label: 'Search Sessions', value: typed, onChange: setTyped }}
      failure={failure ?? readFailure}
    >
      {pages.loading ? <PickerSkeleton label="Reading this project’s Sessions" /> : null}
      {choices.length === 0 && pages.settled && !pages.hasMore ? (
        <PickerNote>{emptyNote(typed.trim())}</PickerNote>
      ) : null}
      {choices.length === 0 ? null : (
        <ul ref={list} aria-label="Sessions of this project">
          {choices.map((choice) => (
            <ChoiceRow
              key={String(choice.sessionId)}
              url={url}
              choice={choice}
              onFailure={setFailure}
            />
          ))}
        </ul>
      )}
      {pages.hasMore ? (
        <PickerRowButton busy={pages.loadingMore} onPress={loadMore}>
          Load more sessions
        </PickerRowButton>
      ) : null}
      {pages.failed && pages.found.length === 0 ? (
        <PickerRowButton busy={false} onPress={() => void pages.retry()}>
          Try again
        </PickerRowButton>
      ) : null}
    </PickerPanel>
  )
}

/**
 * The picker, drawn from the ⋯ menu it wraps (`children`): Escape or a press outside closes it,
 * and focus goes back to the menu's button.
 */
export function SessionLinkPicker({
  url,
  projectPath,
  open,
  onOpenChange,
  children,
}: {
  readonly url: string
  readonly projectPath: string
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly children: ReactNode
}) {
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      placement="bottom-end"
      role="dialog"
      escapeClipping
      ariaLabel="Link to a Session"
      trigger={children}
    >
      <SessionChoices url={url} projectPath={projectPath} />
    </Popover>
  )
}
