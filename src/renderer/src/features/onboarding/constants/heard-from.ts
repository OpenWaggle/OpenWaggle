import type { UsageStatisticsHeardFromAnswer } from '@shared/usage-statistics/heard-from'

interface HeardFromChoice {
  readonly value: UsageStatisticsHeardFromAnswer
  readonly label: string
}

export const HeardFromConstants = {
  Question: 'How did you hear about OpenWaggle?',
  /** In the contract's order, with "Prefer not to say" last; it sends nothing. */
  Choices: [
    { value: 'search', label: 'Search engine' },
    { value: 'social', label: 'Social media' },
    { value: 'hacker_news', label: 'Hacker News' },
    { value: 'reddit', label: 'Reddit' },
    { value: 'youtube', label: 'YouTube' },
    { value: 'friend', label: 'A friend or colleague' },
    { value: 'github', label: 'GitHub' },
    { value: 'newsletter', label: 'A newsletter or blog' },
    { value: 'ai_assistant', label: 'An AI assistant' },
    { value: 'other', label: 'Other' },
    { value: 'declined', label: 'Prefer not to say' },
  ] satisfies readonly HeardFromChoice[],
  /** How often to look again while the Session Host has not settled whether the Install is new. */
  PendingRefetchMs: 10_000,
} as const
