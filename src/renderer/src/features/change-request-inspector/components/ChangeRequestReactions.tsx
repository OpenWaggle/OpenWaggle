import {
  CHANGE_REQUEST_REACTIONS,
  type ChangeRequestReaction,
  type ChangeRequestReactionContent,
} from '@shared/types/change-request-conversation'
import { SmilePlus } from 'lucide-react'
import { useState } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { WriteError, writeFailureMessage } from './change-request-write-parts'

const REACTION_LOOK: Readonly<
  Record<ChangeRequestReactionContent, { readonly emoji: string; readonly name: string }>
> = {
  'thumbs-up': { emoji: '👍', name: 'Thumbs up' },
  'thumbs-down': { emoji: '👎', name: 'Thumbs down' },
  laugh: { emoji: '😄', name: 'Laugh' },
  hooray: { emoji: '🎉', name: 'Hooray' },
  confused: { emoji: '😕', name: 'Confused' },
  heart: { emoji: '❤️', name: 'Heart' },
  rocket: { emoji: '🚀', name: 'Rocket' },
  eyes: { emoji: '👀', name: 'Eyes' },
}

/** A reaction the person just gave or took back, shown before the host's next read says so. */
interface Toggle {
  /** The reactions it was applied to; a new read of them replaces it. */
  readonly base: readonly ChangeRequestReaction[]
  readonly content: ChangeRequestReactionContent
  readonly reacted: boolean
}

/** The reactions with a count, in the host's order of the eight, with `toggle` applied. */
function shownReactions(reactions: readonly ChangeRequestReaction[], toggle: Toggle | null) {
  const byContent = new Map(reactions.map((reaction) => [reaction.content, reaction]))
  if (toggle !== null) {
    const was = byContent.get(toggle.content)
    if ((was?.viewerReacted ?? false) !== toggle.reacted) {
      byContent.set(toggle.content, {
        content: toggle.content,
        count: (was?.count ?? 0) + (toggle.reacted ? 1 : -1),
        viewerReacted: toggle.reacted,
      })
    }
  }
  return CHANGE_REQUEST_REACTIONS.flatMap((content) => {
    const reaction = byContent.get(content)
    return reaction !== undefined && reaction.count > 0 ? [reaction] : []
  })
}

function ReactionPicker({
  shown,
  onPick,
}: {
  readonly shown: readonly ChangeRequestReaction[]
  readonly onPick: (content: ChangeRequestReactionContent, reacted: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const yours = new Set(shown.filter((reaction) => reaction.viewerReacted).map((r) => r.content))
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      role="menu"
      ariaLabel="Reactions"
      focusChecked={false}
      placement="top-start"
      className="grid grid-cols-4 gap-0.5 p-1"
      trigger={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Add a reaction"
          title="Add a reaction"
          onClick={() => setOpen(!open)}
        >
          <SmilePlus className="size-3.5" aria-hidden="true" />
        </Button>
      }
    >
      {CHANGE_REQUEST_REACTIONS.map((content) => (
        <Button
          key={content}
          variant="ghost"
          size="icon-md"
          role="menuitemcheckbox"
          aria-checked={yours.has(content)}
          aria-label={REACTION_LOOK[content].name}
          title={REACTION_LOOK[content].name}
          className={cn('text-base', yours.has(content) && 'bg-bg-hover')}
          onClick={() => {
            setOpen(false)
            onPick(content, !yours.has(content))
          }}
        >
          {REACTION_LOOK[content].emoji}
        </Button>
      ))}
    </Popover>
  )
}

function ReactionChip({
  reaction,
  onToggle,
}: {
  readonly reaction: ChangeRequestReaction
  readonly onToggle: (() => void) | null
}) {
  const { emoji, name } = REACTION_LOOK[reaction.content]
  const label = `${name}, ${String(reaction.count)}`
  const look = cn(
    'inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs tabular-nums',
    reaction.viewerReacted
      ? 'border-accent text-text-primary'
      : 'border-border text-text-secondary',
  )
  if (onToggle === null) {
    return (
      <span role="img" aria-label={label} title={name} className={look}>
        {emoji} {reaction.count}
      </span>
    )
  }
  return (
    <Button
      variant="unstyled"
      aria-pressed={reaction.viewerReacted}
      aria-label={label}
      title={reaction.viewerReacted ? `${name}: take yours back` : name}
      className={cn(look, 'hover:bg-bg-hover')}
      onClick={onToggle}
    >
      {emoji} {reaction.count}
    </Button>
  )
}

/**
 * A comment's reactions with their counts and, where the host takes reactions, the eight to pick
 * from. A reaction shows at once and goes back if the host refuses it, with the host's sentence.
 */
export function ChangeRequestReactions({
  url,
  subjectId,
  reactions,
  canReact,
}: {
  readonly url: string
  readonly subjectId: string
  readonly reactions: readonly ChangeRequestReaction[]
  readonly canReact: boolean
}) {
  const { write, pending } = useChangeRequestWrite(url)
  const [toggle, setToggle] = useState<Toggle | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A new read of the reactions replaces what the person did on the old one.
  const shown = shownReactions(reactions, toggle?.base === reactions ? toggle : null)
  const react = async (content: ChangeRequestReactionContent, reacted: boolean) => {
    if (pending) return
    setError(null)
    setToggle({ base: reactions, content, reacted })
    const result = await write({ action: 'react', subjectId, content, reacted })
    if (result.status !== 'done') setToggle(null)
    setError(writeFailureMessage(result))
  }
  if (shown.length === 0 && !canReact) return null
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-1" aria-busy={pending}>
        {shown.map((reaction) => (
          <ReactionChip
            key={reaction.content}
            reaction={reaction}
            onToggle={canReact ? () => void react(reaction.content, !reaction.viewerReacted) : null}
          />
        ))}
        {canReact ? (
          <ReactionPicker shown={shown} onPick={(content, on) => void react(content, on)} />
        ) : null}
      </div>
      {error === null ? null : <WriteError message={error} />}
    </div>
  )
}
