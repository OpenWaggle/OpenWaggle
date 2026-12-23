/** A request's state when it was picked; null when the Host had not read it. */
export type ChangeRequestMentionState = 'open' | 'draft' | 'merged' | 'closed' | null

/** What a `#` chip holds: the agent reads the address, the person sees the rest. */
export interface ChangeRequestMention {
  readonly url: string
  readonly number: number | null
  readonly title: string
  readonly state: ChangeRequestMentionState
}
