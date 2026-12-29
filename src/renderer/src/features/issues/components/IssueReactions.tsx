import type { IssueReactionGroup } from '@shared/types/issue-tracker'
import { SmilePlus } from 'lucide-react'
import { useState } from 'react'
import { useIssueWrite } from '@/queries/issue-page-writes'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'

const STANDARD_REACTIONS = [
  { content: 'thumbs-up', emoji: '👍', name: 'Thumbs up' },
  { content: 'thumbs-down', emoji: '👎', name: 'Thumbs down' },
  { content: 'laugh', emoji: '😄', name: 'Laugh' },
  { content: 'hooray', emoji: '🎉', name: 'Hooray' },
  { content: 'confused', emoji: '😕', name: 'Confused' },
  { content: 'heart', emoji: '❤️', name: 'Heart' },
  { content: 'rocket', emoji: '🚀', name: 'Rocket' },
  { content: 'eyes', emoji: '👀', name: 'Eyes' },
] as const

const ALIAS_MAP: Readonly<Record<string, { readonly emoji: string; readonly name: string }>> = {
  '+1': { emoji: '👍', name: 'Thumbs up' },
  THUMBS_UP: { emoji: '👍', name: 'Thumbs up' },
  '-1': { emoji: '👎', name: 'Thumbs down' },
  THUMBS_DOWN: { emoji: '👎', name: 'Thumbs down' },
  LAUGH: { emoji: '😄', name: 'Laugh' },
  HOORAY: { emoji: '🎉', name: 'Hooray' },
  CONFUSED: { emoji: '😕', name: 'Confused' },
  HEART: { emoji: '❤️', name: 'Heart' },
  ROCKET: { emoji: '🚀', name: 'Rocket' },
  EYES: { emoji: '👀', name: 'Eyes' },
}

function reactionMeta(content: string) {
  const standard = STANDARD_REACTIONS.find((entry) => entry.content === content)
  if (standard !== undefined) return standard
  const alias = ALIAS_MAP[content]
  if (alias !== undefined) return { content, ...alias }
  return { content, emoji: content, name: content }
}

interface OptimisticToggle {
  readonly base: readonly IssueReactionGroup[]
  readonly content: string
  readonly reacted: boolean
}

function mergeReactions(reactions: readonly IssueReactionGroup[], toggle: OptimisticToggle | null) {
  const byContent = new Map(reactions.map((item) => [item.content, item]))
  if (toggle !== null) {
    const existing = byContent.get(toggle.content)
    if ((existing?.viewerHasReacted ?? false) !== toggle.reacted) {
      byContent.set(toggle.content, {
        content: toggle.content,
        count: (existing?.count ?? 0) + (toggle.reacted ? 1 : -1),
        viewerHasReacted: toggle.reacted,
      })
    }
  }
  return [...byContent.values()].filter((item) => item.count > 0)
}

function IssueReactionPicker({
  mine,
  onPick,
}: {
  readonly mine: ReadonlySet<string>
  readonly onPick: (content: string, reacted: boolean) => void
}) {
  const [open, setOpen] = useState(false)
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
      {STANDARD_REACTIONS.map((item) => (
        <Button
          key={item.content}
          variant="ghost"
          size="icon-md"
          role="menuitemcheckbox"
          aria-checked={mine.has(item.content)}
          aria-label={item.name}
          title={item.name}
          className={cn('text-base', mine.has(item.content) && 'bg-bg-hover')}
          onClick={() => {
            setOpen(false)
            onPick(item.content, !mine.has(item.content))
          }}
        >
          {item.emoji}
        </Button>
      ))}
    </Popover>
  )
}

export function IssueReactions({
  url,
  subjectId,
  reactions,
  canReact,
}: {
  readonly url: string
  readonly subjectId?: string
  readonly reactions: readonly IssueReactionGroup[]
  readonly canReact: boolean
}) {
  const { write, pending } = useIssueWrite(url)
  const [toggle, setToggle] = useState<OptimisticToggle | null>(null)
  const [error, setError] = useState<string | null>(null)

  const shown = mergeReactions(reactions, toggle?.base === reactions ? toggle : null)
  const mine = new Set(shown.filter((item) => item.viewerHasReacted).map((item) => item.content))

  if (shown.length === 0 && !canReact) return null

  async function handleReact(content: string, reacted: boolean) {
    if (pending) return
    setError(null)
    setToggle({ base: reactions, content, reacted })
    const result = await write({
      action: 'react',
      ...(subjectId === undefined ? {} : { subjectId }),
      content,
      reacted,
    })
    if (result.status !== 'done') {
      setToggle(null)
      if (result.status !== 'cancelled') setError(result.message)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-1" aria-busy={pending}>
        {shown.map((reaction) => {
          const meta = reactionMeta(reaction.content)
          const label = `${meta.name}, ${String(reaction.count)}`
          const classes = cn(
            'inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs tabular-nums',
            reaction.viewerHasReacted
              ? 'border-accent text-text-primary'
              : 'border-border text-text-secondary',
          )
          if (!canReact) {
            return (
              <span
                key={reaction.content}
                role="img"
                aria-label={label}
                title={meta.name}
                className={classes}
              >
                {meta.emoji} {reaction.count}
              </span>
            )
          }
          return (
            <Button
              key={reaction.content}
              variant="unstyled"
              aria-pressed={reaction.viewerHasReacted}
              aria-label={label}
              title={reaction.viewerHasReacted ? `${meta.name}: remove reaction` : meta.name}
              onClick={() => void handleReact(reaction.content, !reaction.viewerHasReacted)}
              className={cn(classes, 'hover:bg-bg-hover')}
            >
              {meta.emoji} {reaction.count}
            </Button>
          )
        })}
        {canReact ? (
          <IssueReactionPicker mine={mine} onPick={(c, on) => void handleReact(c, on)} />
        ) : null}
      </div>
      {error === null ? null : (
        <p role="alert" className="text-xs text-error-text">
          {error}
        </p>
      )}
    </div>
  )
}
