import { cn } from '@/shared/lib/cn'
import type { ChangeRequestMention } from '../model/change-request-mention'
import { ChangeRequestStateGlyph, changeRequestStateLabel } from './ChangeRequestStateGlyph'

/** The chip a `#` pick becomes: state glyph, number and title, as the file chip looks. */
export function ChangeRequestMentionChip({ mention }: { readonly mention: ChangeRequestMention }) {
  const state = changeRequestStateLabel(mention.state)
  const number = mention.number === null ? null : `#${mention.number}`
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded bg-accent-fill/10 px-1.5 py-0.5 text-sm text-accent',
        'select-none cursor-default',
      )}
      title={[number, mention.title, state].filter(Boolean).join(' · ')}
    >
      <ChangeRequestStateGlyph state={mention.state} className="size-3" />
      {number === null ? null : <span className="shrink-0">{number}</span>}
      <span className="max-w-50 truncate">{mention.title}</span>
    </span>
  )
}
