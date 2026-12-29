import { Plus } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'

export function LinkUrlControl({
  buttonLabel,
  placeholder,
  inputLabel,
  emptyError,
  onLink,
}: {
  readonly buttonLabel: string
  readonly placeholder: string
  readonly inputLabel: string
  readonly emptyError: string
  readonly onLink: (url: string) => Promise<string | null>
}) {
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
    requestAnimationFrame(() => opener.current?.focus())
  }

  async function submit() {
    if (pending) return
    const url = value.trim()
    if (url.length === 0) {
      setProblem(emptyError)
      return
    }
    setPending(true)
    setProblem(null)
    try {
      const next = await onLink(url)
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
        <span className="min-w-0 flex-1 truncate">{buttonLabel}</span>
      </Button>
    )
  }

  return (
    <form
      noValidate
      aria-label={buttonLabel}
      className="flex flex-col gap-1.5 px-2 py-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        close()
      }}
    >
      <TextInput
        ref={field}
        inputSize="sm"
        type="url"
        value={value}
        placeholder={placeholder}
        aria-label={inputLabel}
        aria-invalid={problem === null ? undefined : true}
        aria-describedby={problemId}
        spellCheck={false}
        onChange={(event) => {
          setValue(event.target.value)
          if (problem !== null) setProblem(null)
        }}
      />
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
