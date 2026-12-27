import type {
  ChangeRequestReaction,
  ChangeRequestReactionContent,
} from '@shared/types/change-request-conversation'

/* GitLab's award emoji that stand for the contract's reactions. Any other emoji is left out. */

export const AWARD_NAMES: Readonly<Record<ChangeRequestReactionContent, string>> = {
  'thumbs-up': 'thumbsup',
  'thumbs-down': 'thumbsdown',
  laugh: 'laughing',
  hooray: 'tada',
  confused: 'confused',
  heart: 'heart',
  rocket: 'rocket',
  eyes: 'eyes',
}

const REACTIONS: ReadonlyMap<string, ChangeRequestReactionContent> = new Map(
  Object.entries(AWARD_NAMES).flatMap(([content, name]) =>
    isReaction(content) ? [[name, content] as const] : [],
  ),
)

function isReaction(value: string): value is ChangeRequestReactionContent {
  return value in AWARD_NAMES
}

/** The awards on one note or request as reactions, counted, with the viewer's own marked. */
export function toReactions(
  awards: readonly { readonly name: string; readonly user: { readonly username: string } | null }[],
  viewer: string | null,
) {
  const counted = new Map<ChangeRequestReactionContent, { count: number; viewerReacted: boolean }>()
  for (const award of awards) {
    const content = REACTIONS.get(award.name)
    if (content === undefined) continue
    const entry = counted.get(content) ?? { count: 0, viewerReacted: false }
    entry.count += 1
    if (viewer !== null && award.user?.username === viewer) entry.viewerReacted = true
    counted.set(content, entry)
  }
  return [...counted].map(([content, entry]) => {
    const reaction: ChangeRequestReaction = { content, ...entry }
    return reaction
  })
}
