import type { AgentAuthorizationScopeKey } from '@shared/types/agent-authorization-grants'
import type { AgentLoopInteractionResponse } from '@shared/types/agent-loop-interaction'
import { ChevronDown } from 'lucide-react'
import { type FocusEvent, type KeyboardEvent, useRef, useState } from 'react'
import { useClickOutside } from '@/shared/hooks/useClickOutside'
import { useTopLayerPopover } from '@/shared/hooks/useTopLayerPopover'
import { Button } from '@/shared/ui/Button'
import { allowScopeChoices } from '../lib/agent-authorization-ribbon-model'

/** As wide as `max-w-80` was: the choices wrap past it. */
const CHOICES_MAX_WIDTH = '20rem'

/**
 * `Allow…`: the standing approvals, each stating what it covers, held behind one button so none is a
 * stray click away (`AgentAuthorizationRibbon`). A request with no choice beyond "Allow once", such
 * as a pull request approval, shows no `Allow…` at all.
 */
export function AllowScopeMenu({
  scopeKey,
  projectName,
  busy,
  submit,
}: {
  readonly scopeKey: AgentAuthorizationScopeKey
  readonly projectName: string | null
  readonly busy: boolean
  readonly submit: (response: AgentLoopInteractionResponse) => void
}) {
  const choices = allowScopeChoices(scopeKey, projectName)
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const choicesRef = useRef<HTMLFieldSetElement>(null)
  // In the top layer, so the scrolling dock of a small chat cannot clip it, and placed inside the
  // window: the project choice names its whole resource, a hash for an action, which in a 420px
  // pop-out ran past the window's left edge (docs/specs/session-pop-out.md, "The chat surface at
  // small sizes").
  useTopLayerPopover({
    enabled: open,
    containerRef,
    panelRef: choicesRef,
    placement: 'top-end',
    maxWidth: CHOICES_MAX_WIDTH,
  })
  // A press outside the choices only closes them, as for every menu: on "Allow once" beside them it
  // also allowed the request.
  useClickOutside(containerRef, () => setOpen(false), open)

  // Escape closes the menu and stops there, so the section handler does not also return the caret on
  // the same keystroke. Without this the menu stayed mounted, floating over the transcript with
  // "Always allow…" armed, while focus moved back to the composer: one stray click away from writing
  // a persistent grant, which is the exact thing holding the scopes behind `Allow…` was meant to
  // prevent.
  function closeOnEscape(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'Escape' || !open) return
    event.stopPropagation()
    setOpen(false)
  }

  // Handlers sit on the controls rather than a wrapping div so the menu closes whenever focus
  // genuinely leaves it, as Tab out of it does.
  function closeOnBlur(event: FocusEvent<HTMLButtonElement>) {
    if (containerRef.current?.contains(event.relatedTarget)) return
    setOpen(false)
  }

  if (choices.length === 0) return null

  return (
    <div className="relative" ref={containerRef}>
      <Button
        aria-expanded={open}
        disabled={busy}
        onBlur={closeOnBlur}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={closeOnEscape}
        size="xs"
        variant="secondary"
      >
        <span className="inline-flex items-center gap-1">
          Allow…
          <ChevronDown className="size-3" />
        </span>
      </Button>
      {open ? (
        // A group of buttons, not `role="menu"`. Declaring the ARIA menu pattern without arrow-key
        // navigation or a focus move into the menu told screen-reader users a menu had opened and
        // then gave them none of the behaviour it promises.
        // `min-w-0`: a fieldset is at least as wide as its widest word unless told otherwise.
        <fieldset
          className="w-max min-w-0 overflow-hidden rounded-lg border border-border bg-bg-secondary text-text-primary shadow-xl shadow-bg/40"
          disabled={busy}
          popover="manual"
          ref={choicesRef}
        >
          <legend className="sr-only">Approval scope</legend>
          {choices.map((choice) => (
            <Button
              align="start"
              className="w-full rounded-none px-3 py-2 text-left text-xs whitespace-normal wrap-anywhere pointer-coarse:min-h-touch"
              disabled={busy}
              key={choice.scope}
              onBlur={closeOnBlur}
              onClick={() => {
                setOpen(false)
                submit({ kind: 'confirm', accepted: true, scope: choice.scope })
              }}
              onKeyDown={closeOnEscape}
              variant="ghost"
            >
              {choice.label}
            </Button>
          ))}
        </fieldset>
      ) : null}
    </div>
  )
}
