import type { AgentLoopSelectInteraction } from '@shared/types/agent-loop-interaction'
import { useRef } from 'react'
import { useSelectWouldClip } from '@/shared/hooks/useSelectWouldClip'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import type { DockedCardLayout } from '@/shared/ui/DockedCardActions'
import { useCheckedChoiceInView } from '../hooks/useCheckedChoiceInView'
import type { HeldAnswer } from '../hooks/useHeldAnswer'
import type { AgentInteractionSubmit } from './agent-interaction-control-types'
import { InteractionControlsLayout } from './InteractionControlsLayout'
import { useChatDisplayText, useChatDisplayTextFormatter } from './ChatDisplayPathContext'

/** The select's font, which decides whether its text fits. */
const SELECT_TEXT_CLASS = 'text-sm'

/**
 * The choices as a list of options that wrap, each read in full: for when a select would cut them.
 * A coarse pointer makes each a whole 40px target. Its height is capped in every chat, where it
 * scrolls on its own (`[data-choice-list]` in `globals.css`), with its checked choice in view.
 */
function ChoiceList({
  label,
  name,
  choices,
  selected,
  busy,
  onSelect,
}: {
  readonly label: string
  readonly name: string
  readonly choices: readonly { readonly value: string; readonly text: string }[]
  readonly selected: string
  readonly busy: boolean
  readonly onSelect: (value: string) => void
}) {
  const listRef = useRef<HTMLFieldSetElement>(null)
  useCheckedChoiceInView(listRef)
  return (
    <fieldset
      aria-label={label}
      className="m-0 grid min-w-0 auto-rows-max gap-1 border-0 p-0"
      // At most 40% of the chat's height and 16rem, scrolling on its own, in every chat
      // (`globals.css`). Each row as tall as its text: an `auto` row of a capped grid shrinks to
      // its item's minimum, a touch row's 2.5rem, and the text of a wrapped choice spilled over its
      // neighbours on a phone page.
      data-choice-list=""
      disabled={busy}
      ref={listRef}
    >
      {choices.map((choice) => (
        <label
          className={cn(
            'flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs leading-5 pointer-coarse:min-h-touch pointer-coarse:items-center',
            choice.value === selected
              ? 'border-accent/40 bg-accent-fill/8 text-text-primary'
              : 'border-border text-text-secondary hover:bg-bg-hover',
          )}
          key={choice.value}
        >
          <input
            checked={choice.value === selected}
            className="mt-1 shrink-0 accent-accent pointer-coarse:mt-0"
            name={name}
            onChange={() => onSelect(choice.value)}
            type="radio"
            value={choice.value}
          />
          <span className="min-w-0 wrap-anywhere">{choice.text}</span>
        </label>
      ))}
    </fieldset>
  )
}

export function AgentInteractionSelectControls({
  interaction,
  busy,
  submit,
  answer,
  layout,
}: {
  readonly interaction: AgentLoopSelectInteraction
  readonly busy: boolean
  readonly submit: AgentInteractionSubmit
  readonly answer: HeldAnswer
  readonly layout?: DockedCardLayout
}) {
  const selected = answer.value ?? interaction.choices[0] ?? ''
  const setSelected = answer.set
  const displayTitle = useChatDisplayText(interaction.title)
  const formatDisplayText = useChatDisplayTextFormatter()
  const choices = interaction.choices.map((value) => ({ value, text: formatDisplayText(value) }))
  const fieldRef = useRef<HTMLDivElement>(null)
  const clips = useSelectWouldClip(
    fieldRef,
    choices.map((choice) => choice.text),
    SELECT_TEXT_CLASS,
  )
  return (
    <InteractionControlsLayout
      actions={
        <>
          <Button
            aria-label={`Select for ${displayTitle}`}
            disabled={busy || selected.length === 0}
            onClick={() => submit({ kind: 'select', selected })}
            variant="accent"
          >
            Select
          </Button>
          <Button
            aria-label={`Cancel ${displayTitle}`}
            disabled={busy}
            onClick={() => submit({ kind: 'select', selected: null })}
          >
            Cancel
          </Button>
        </>
      }
      field={
        <div className="min-w-0" ref={fieldRef}>
          {clips ? (
            <ChoiceList
              busy={busy}
              choices={choices}
              label={displayTitle}
              name={`choices-${interaction.interactionId}`}
              selected={selected}
              onSelect={setSelected}
            />
          ) : (
            <Select
              aria-label={displayTitle}
              className={cn('w-full', SELECT_TEXT_CLASS)}
              disabled={busy}
              title={choices.find((choice) => choice.value === selected)?.text ?? ''}
              value={selected}
              onChange={(event) => setSelected(event.currentTarget.value)}
            >
              {choices.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.text}
                </option>
              ))}
            </Select>
          )}
        </div>
      }
      {...(layout === undefined ? {} : { layout })}
    />
  )
}
