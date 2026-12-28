import { useQueryClient } from '@tanstack/react-query'
import { Check, Loader2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useSessions } from '@/features/sessions/hooks'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { useLinkedChangeRequestActions } from '@/queries/linked-change-requests'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { useLinkedSession } from '../hooks/use-linked-session'
import { type SessionLinkChoice, sessionLinkChoices } from '../model/session-link-choices'
import { moveBetweenFields, PickerNote, PickerPanel } from './picker-parts'

/*
 * "Link to session…" on the Pull requests page (story 21): the Sessions of the request's project,
 * newest first and searchable, each linked to the request with a press, or unlinked when it already
 * links it. A link is the person's own (source `person`), through the same call as the Summary's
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
        aria-label={`${action} ${choice.linked ? 'from' : 'to'} “${choice.title}”`}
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
        <span className="min-w-0 flex-1 truncate">{choice.title}</span>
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

function SessionChoices({
  url,
  projectPath,
}: {
  readonly url: string
  readonly projectPath: string
}) {
  const [typed, setTyped] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const { sessions } = useSessions()
  const linked = useLinkedSession(url).sessions
  const choices = sessionLinkChoices({ projectPath, sessions, linked, typed })
  const none =
    typed.trim() === ''
      ? 'This project has no Sessions yet.'
      : `No Session matches “${typed.trim()}”.`
  return (
    <PickerPanel
      filter={{ label: 'Search Sessions', value: typed, onChange: setTyped }}
      failure={failure}
    >
      {choices.length === 0 ? (
        <PickerNote>{none}</PickerNote>
      ) : (
        <ul aria-label="Sessions of this project">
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
