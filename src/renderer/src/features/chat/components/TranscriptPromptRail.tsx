import { useEffect, useId, useLayoutEffect, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { PromptRail } from '../lib/prompt-rail'
import type { PromptRailActive, PromptRailInput } from '../lib/prompt-rail-input'
import {
  earlierPrompts,
  type PromptPreview,
  promptPreview,
  promptRailKeys,
} from '../lib/prompt-rail-items'
import { promptRailPreviewId } from '../lib/prompt-rail-marks'

const KEY_SEPARATOR = '\u0000'

/**
 * The prompts' row keys for a joined key, memoized on the string alone. The rows are a new array on
 * every stream event while the prompts among them rarely change, so the markers render only when
 * a prompt is added, loaded or re-keyed.
 */
function usePromptKeys(joined: string) {
  // It calls no hook, so the compiler skips it unless asked.
  'use memo'
  const keys: readonly string[] = joined === '' ? [] : joined.split(KEY_SEPARATOR)
  return keys
}

function PromptRailMarkers({
  id,
  count,
  rail,
}: {
  readonly id: string
  readonly count: number
  readonly rail: PromptRail
}) {
  return (
    <div
      id={id}
      ref={(element) => rail.attach(element)}
      role="toolbar"
      aria-orientation="vertical"
      aria-label="Jump to a user message"
      className="prompt-rail-list"
      {...rail.handlers}
    >
      {Array.from({ length: count }, (_, index) => (
        // Markers are alike and positional: which prompt each stands for is the rail's to know.
        <Button
          key={index}
          variant="unstyled"
          type="button"
          tabIndex={-1}
          aria-label={`Jump to user message ${String(index + 1)}`}
          className="prompt-rail-item"
        />
      ))}
    </div>
  )
}

function PromptRailPreview({
  id,
  top,
  preview,
}: {
  readonly id: string
  readonly top: number
  readonly preview: PromptPreview
}) {
  return (
    // Display only: it lies over the conversation, and the marker under it keeps the pointer.
    <div
      id={id}
      role="tooltip"
      style={{ top }}
      className="pointer-events-none absolute left-full w-80 -translate-y-1/2 rounded-xl border border-border-light bg-bg-secondary p-2 text-sm text-text-primary shadow-xl"
    >
      <div className="truncate font-medium">{preview.label || '(No content)'}</div>
      {preview.reply ? (
        <div className="mt-1 line-clamp-3 text-text-secondary">{preview.reply}</div>
      ) : null}
    </div>
  )
}

/**
 * The prompt rail: one marker per message the user wrote, in the transcript's left gutter, to see
 * where a long Session's prompts are and jump between them (ADR 0075). Modelled on the Codex
 * desktop app's rail: at least four prompts, a gutter wide enough to hold it, the turns in view
 * lit, a preview of the prompt and how its turn ended on hover or focus, and a press or a scrub to
 * go there.
 */
export function TranscriptPromptRail(input: PromptRailInput) {
  const { rows, keys, session, host } = input
  const earlier = earlierPrompts(input.remoteHistory)
  const items = usePromptKeys(promptRailKeys(earlier, rows, keys, host).join(KEY_SEPARATOR))
  const [shown, setShown] = useState(false)
  const [active, setActive] = useState<PromptRailActive | null>(null)
  const [rail] = useState(() => new PromptRail(session, { setShown, setActive }, host))
  const id = useId()

  // After the commit, so the markers the rail lights are the ones for these prompts.
  useLayoutEffect(() => {
    rail.setItems(items)
  }, [rail, items])
  useEffect(() => rail.connect(), [rail])

  if (!shown || items.length < host.minPrompts) return null
  const activeKey = active === null ? undefined : items[active.index]
  return (
    // A coarse pointer has no room for touch-sized markers: the transcript scrolls instead.
    <nav
      aria-label="User messages"
      className="prompt-rail absolute top-1/2 left-3 z-20 flex -translate-y-1/2 flex-col pointer-coarse:hidden"
    >
      <PromptRailMarkers id={id} count={items.length} rail={rail} />
      {active !== null && activeKey !== undefined ? (
        <PromptRailPreview
          id={promptRailPreviewId(id)}
          top={active.top}
          preview={promptPreview({ key: activeKey, earlier, rows, keys, host })}
        />
      ) : null}
    </nav>
  )
}
