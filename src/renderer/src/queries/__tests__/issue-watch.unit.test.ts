import { describe, expect, it } from 'vitest'
import { SessionId } from '@shared/types/brand'
import type { LinkedIssue } from '@shared/types/linked-issue'
import { linkedIssueAt } from '../issue-watch'

function linked(url: string, key: string) {
  const link: LinkedIssue = {
    sessionId: SessionId('session-1'),
    key,
    identity: {
      tracker: 'gitlab',
      host: 'gitlab.example.test',
      owner: 'acme',
      repository: 'widgets',
      number: 12,
      url,
    },
    source: 'person',
    linkedAt: 1_000,
    watch: null,
    snapshot: null,
  }
  return link
}

describe('linkedIssueAt', () => {
  it('finds the link by its address, ignoring case and a trailing slash', () => {
    const issue = linked('https://gitlab.example.test/acme/widgets/-/issues/12', 'issue:x')
    expect(linkedIssueAt([issue], 'HTTPS://gitlab.example.test/acme/widgets/-/issues/12/')).toBe(
      issue,
    )
  })

  it('finds a link the person pasted as http, or without the GitLab "/-/", by its key', () => {
    const issue = linked(
      'http://gitlab.example.test/acme/widgets/issues/12',
      'issue:gitlab.example.test/acme/widgets#12',
    )
    expect(linkedIssueAt([issue], 'https://gitlab.example.test/acme/widgets/-/issues/12')).toBe(
      issue,
    )
  })

  it('answers null for another issue', () => {
    const issue = linked(
      'https://gitlab.example.test/acme/widgets/-/issues/12',
      'issue:gitlab.example.test/acme/widgets#12',
    )
    expect(
      linkedIssueAt([issue], 'https://gitlab.example.test/acme/widgets/-/issues/13'),
    ).toBeNull()
  })
})
