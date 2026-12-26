import { useId, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'

/** Suggestions a typed filter shows under its field. */
const SHOWN_SUGGESTIONS = 6

/**
 * A filter whose value is typed (a label, an author): a field that applies on Enter, the values
 * the loaded rows carry as suggestions, and a way to turn the filter off.
 */
export function PullRequestTextFilter({
  name,
  value,
  suggestions,
  placeholder,
  onApply,
}: {
  readonly name: string
  readonly value: string | null
  readonly suggestions: readonly string[]
  readonly placeholder: string
  /** Null turns the filter off. */
  readonly onApply: (value: string | null) => void
}) {
  const [text, setText] = useState(value ?? '')
  const fieldId = useId()
  const typed = text.trim().toLowerCase()
  const matches = suggestions
    .filter((entry) => entry.toLowerCase().includes(typed) && entry !== value)
    .slice(0, SHOWN_SUGGESTIONS)

  return (
    <form
      className="flex flex-col gap-1 px-2 py-1"
      onSubmit={(event) => {
        event.preventDefault()
        onApply(text.trim() === '' ? null : text.trim())
      }}
    >
      <label htmlFor={fieldId} className="px-1 pt-1 text-xs font-medium text-text-tertiary">
        {name}
      </label>
      <TextInput
        id={fieldId}
        inputSize="sm"
        value={text}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        className="text-xs"
      />
      {matches.length > 0 ? (
        <ul aria-label="Suggestions" className="flex flex-col py-1">
          {matches.map((entry) => (
            <li key={entry}>
              <Button
                variant="row"
                size="xs"
                title={entry}
                onClick={() => onApply(entry)}
                className="min-h-7 px-2"
              >
                <span className="min-w-0 truncate">{entry}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-center justify-end gap-1.5 pt-1 pb-1">
        {value === null ? null : (
          <Button variant="ghost" size="xs" onClick={() => onApply(null)}>
            Any {name.toLowerCase()}
          </Button>
        )}
        <Button type="submit" variant="secondary" size="xs" disabled={text.trim() === ''}>
          Apply
        </Button>
      </div>
    </form>
  )
}
