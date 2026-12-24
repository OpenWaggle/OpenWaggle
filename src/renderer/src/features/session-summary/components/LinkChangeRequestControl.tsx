import type { SessionId } from '@shared/types/brand'
import type {
  LinkChangeRequestResult,
  LinkedChangeRequestIdentity,
} from '@shared/types/linked-change-request'
import { Plus } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import {
  type LinkedChangeRequestCallFailure,
  useLinkedChangeRequestActions,
} from '@/queries/linked-change-requests'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'

/** "pull request" or "merge request" by the link's provider, or "link" for a plain link. */
function linkNoun(identity: LinkedChangeRequestIdentity) {
  if (identity.number === null) return 'link'
  if (identity.provider === 'gitlab') return 'merge request'
  return identity.provider === null ? 'link' : 'pull request'
}

function problemOf(result: LinkChangeRequestResult | LinkedChangeRequestCallFailure) {
  if (result.status === 'refused' || result.status === 'failed') return result.message
  // The form would close as if it linked something: say the Session already had it.
  if (result.status === 'unchanged') {
    return `This ${linkNoun(result.link.identity)} is already linked to this session.`
  }
  // A link the person makes restores one they unlinked, so the Host never answers this to them.
  if (result.status === 'dismissed') return 'This session does not take that link back.'
  return null
}

/**
 * "Link a pull request": a pasted address becomes a Linked change request of the Session. The
 * Host reads the address and refuses one it cannot use; its sentence shows under the field. Enter
 * links, Escape puts the button back and focuses it.
 */
export function LinkChangeRequestControl({
  sessionId,
  noun,
}: {
  readonly sessionId: SessionId
  /** The host's word: "pull request" or "merge request". */
  readonly noun: string
}) {
  const actions = useLinkedChangeRequestActions(sessionId)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const problemId = useId()

  function close() {
    setEditing(false)
    setValue('')
    setProblem(null)
    // The button comes back on the next render; focus it once it is there.
    requestAnimationFrame(() => opener.current?.focus())
  }

  async function submit() {
    if (pending) return
    const url = value.trim()
    if (url.length === 0) {
      setProblem(`Paste the address of a ${noun}.`)
      return
    }
    setPending(true)
    setProblem(null)
    try {
      const next = problemOf(await actions.link({ url }))
      if (next === null) close()
      else setProblem(next)
    } finally {
      setPending(false)
    }
  }

  if (!editing) {
    return (
      <Button
        ref={opener}
        variant="unstyled"
        className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus:bg-bg-hover"
        onClick={() => {
          setEditing(true)
          requestAnimationFrame(() => field.current?.focus())
        }}
      >
        <Plus aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">Link a {noun}</span>
      </Button>
    )
  }

  return (
    // noValidate: the Host judges the address and says why it refuses one, not a browser bubble.
    <form
      noValidate
      aria-label={`Link a ${noun}`}
      className="flex flex-col gap-1.5 px-2 py-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        // The Summary closes on Escape too; this one only closes the field.
        event.stopPropagation()
        close()
      }}
    >
      <TextInput
        ref={field}
        inputSize="sm"
        type="url"
        value={value}
        placeholder={`Paste a ${noun} address`}
        aria-label={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} address`}
        aria-invalid={problem === null ? undefined : true}
        aria-describedby={problemId}
        spellCheck={false}
        onChange={(event) => {
          setValue(event.target.value)
          if (problem !== null) setProblem(null)
        }}
      />
      {/* Always in the tree, so a screen reader announces the refusal when it arrives. */}
      <p
        id={problemId}
        aria-live="polite"
        className={problem === null ? 'sr-only' : 'text-xs break-words text-error-text'}
      >
        {problem ?? ''}
      </p>
      <div className="flex items-center justify-end gap-1.5">
        <Button variant="ghost" size="xs" onClick={close}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="secondary"
          size="xs"
          aria-disabled={pending ? true : undefined}
          className="aria-disabled:cursor-progress"
        >
          {pending ? 'Linking…' : 'Link'}
        </Button>
      </div>
    </form>
  )
}
