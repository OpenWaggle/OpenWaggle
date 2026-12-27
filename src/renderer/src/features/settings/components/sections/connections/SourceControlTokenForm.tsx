import { ExternalLink } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import {
  BusyLabel,
  type HostTokenChange,
  type TokenTarget,
  TokenFailure,
} from './SourceControlHostToken'
import { sourceControlTokenPage } from './source-control-token-page'

/**
 * What the token is for, from what each driver does with it. GitHub: pull requests and their
 * reviews, files and merges (contents), checks and their logs, and re-running workflows. TanStack
 * Source: its repositories and pull requests; its personal tokens start with `tsp_`.
 */
const TOKEN_NEEDS: Readonly<Partial<Record<TokenTarget['provider'], string>>> = {
  github:
    'It needs to read and write pull requests and contents, read checks, and re-run workflows.',
  'tanstack-source':
    'It needs read and write access to repositories and pull requests. A personal token starts with tsp_.',
}

function TokenHint({ target, id }: { readonly target: TokenTarget; readonly id: string }) {
  const needs = TOKEN_NEEDS[target.provider]
  if (needs === undefined) return null
  const page = sourceControlTokenPage(target.provider, target.host)
  return (
    <p id={id} className="basis-full text-xs leading-5 text-text-tertiary">
      {needs}
      {page === null ? null : (
        <>
          {' '}
          <a
            href={page}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium whitespace-nowrap text-accent underline-offset-2 hover:underline"
          >
            Create a token on {target.host}
            <ExternalLink aria-hidden="true" className="size-3" />
          </a>
        </>
      )}
    </p>
  )
}

/** The token field: a password field the Host checks before it saves, cleared once saved. */
export function SourceControlTokenForm({
  target,
  replacing,
  change,
  onClose,
}: {
  readonly target: TokenTarget
  readonly replacing: boolean
  readonly change: HostTokenChange
  readonly onClose: () => void
}) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  // Holds only what the person types: a saved token is never sent back to the window.
  const [value, setValue] = useState('')
  const token = value.trim()
  const saving = change.pending === 'save'
  const refused = change.failure !== null
  // A save already sent cannot be called back, so Cancel waits for the Host's answer.
  const cancel = () => {
    if (saving) return
    change.clearFailure()
    onClose()
  }
  const submit = async () => {
    if (token.length === 0 || change.pending !== null) return
    if (await change.save(token)) onClose()
  }
  const hinted = TOKEN_NEEDS[target.provider] !== undefined
  const describedBy = [refused ? errorId : null, hinted ? hintId : null]
    .filter((part) => part !== null)
    .join(' ')
  return (
    <form
      aria-busy={saving}
      className="mt-3 space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <label htmlFor={id} className="block text-xs font-medium text-text-secondary">
        {replacing ? 'New personal access token' : 'Personal access token'}
        <span className="sr-only"> for {target.host}</span>
      </label>
      {/*
        Beside the field when the row has room. In a stacked row the buttons go last, so the
        refusal stays right under the field it is about.
      */}
      <div className="flex flex-wrap items-center gap-2">
        <TextInput
          id={id}
          type="password"
          inputSize="sm"
          monospace
          autoFocus
          autoComplete="off"
          spellCheck={false}
          // Read-only, not disabled, while saving: a disabled field would drop focus to the page.
          readOnly={saving}
          aria-invalid={refused ? true : undefined}
          aria-describedby={describedBy.length > 0 ? describedBy : undefined}
          placeholder="Paste the token"
          className="min-w-0 flex-1 basis-60 aria-invalid:border-error/60"
          value={value}
          onChange={(event) => {
            setValue(event.target.value)
            // A refusal is about the token it refused, not the one being typed now.
            change.clearFailure()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') cancel()
          }}
        />
        <div className="flex items-center gap-2 @max-2xl/hosts:order-last">
          <Button
            type="submit"
            variant="primary"
            className="h-8 aria-disabled:cursor-progress"
            disabled={token.length === 0 && !saving}
            aria-disabled={saving ? true : undefined}
          >
            <BusyLabel busy={saving}>Save</BusyLabel>
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="h-8 aria-disabled:cursor-progress aria-disabled:opacity-50"
            aria-disabled={saving ? true : undefined}
            onClick={cancel}
          >
            Cancel
          </Button>
        </div>
        {refused ? <TokenFailure id={errorId} message={change.failure ?? ''} /> : null}
        <TokenHint target={target} id={hintId} />
      </div>
    </form>
  )
}
