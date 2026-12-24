import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { HoverCard } from '@/shared/ui/HoverCard'
import {
  changeRequestGlyphLabel,
  changeRequestNeedsMark,
  changeRequestNoun,
  changeRequestNumberLabel,
  changeRequestPresentation,
  isPlainChangeRequestLink,
} from '../lib/change-request-glyph'
import type { SessionChangeRequestGlyphProps } from '../model/sidebar-change-request'

import { QuietBoundary } from './QuietBoundary'
import { SessionChangeRequestCard } from './SessionChangeRequestCard'

/** A row's glyph; one that throws draws nothing and leaves the row standing. */
export function SessionChangeRequestGlyph(props: SessionChangeRequestGlyphProps) {
  return (
    <QuietBoundary>
      <ChangeRequestGlyphButton {...props} />
    </QuietBoundary>
  )
}

/**
 * A Session row's change request glyph (glossary: Linked change request): the main request's
 * state in GitHub's glyph and colour, with a mark when checks failed or changes were requested.
 * It is the one colour on a row that does not mean "needs you", so it stays small and plain:
 * no fill, no border, no pulse. It is a button: focus or a resting pointer opens the hover card
 * of every request the Session links, and a press keeps the card open.
 */
function ChangeRequestGlyphButton({ row, detailed, projectPath }: SessionChangeRequestGlyphProps) {
  const { main, count } = row
  const state = changeRequestPresentation(main)
  const plainLink = isPlainChangeRequestLink(main)
  // A plain link says only where it goes, in its name; its row shows the glyph alone.
  const words = plainLink ? '' : [changeRequestNumberLabel(main), state.word].join(' ').trim()
  const label = changeRequestGlyphLabel(main, count)
  return (
    <HoverCard
      label="Linked to this session"
      trigger={(triggerProps) => (
        <Button
          {...triggerProps}
          variant="unstyled"
          aria-label={label}
          // What a press does; the name says the state.
          aria-description={`Shows the ${changeRequestNoun(main.provider)}s linked to this session`}
          data-qa="sidebar-row-change-request"
          // The row's hover actions stop short of a one-line row's glyph (SessionRowHoverActions).
          data-one-line-glyph={detailed ? undefined : ''}
          data-state={plainLink ? 'link' : (main.state ?? 'unread')}
          className={cn(
            // Above the title's stretched hit area, like every other control on the row.
            'relative z-10 flex shrink-0 items-center gap-1 rounded text-xs tabular-nums transition-colors hover:bg-bg-hover aria-expanded:bg-bg-active',
            // 20px high as the row's other controls; on the 16px second line the margins keep
            // that line's height, so the hit area grows and the row does not.
            detailed ? '-my-0.5 h-5 px-0.5' : 'size-5 justify-center',
          )}
        >
          <span className={cn('relative grid size-3.5 place-items-center', state.tone)}>
            <state.Icon aria-hidden="true" className="size-3.5" />
            {changeRequestNeedsMark(main) ? (
              <span
                aria-hidden="true"
                data-qa="sidebar-row-change-request-mark"
                className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-error"
              />
            ) : null}
          </span>
          {detailed && (words !== '' || count > 1) ? (
            <span className="text-text-tertiary">
              {words}
              {count > 1 ? `${words === '' ? '' : ' '}+${String(count - 1)}` : ''}
            </span>
          ) : null}
        </Button>
      )}
    >
      {(close) => <SessionChangeRequestCard row={row} projectPath={projectPath} onClose={close} />}
    </HoverCard>
  )
}
