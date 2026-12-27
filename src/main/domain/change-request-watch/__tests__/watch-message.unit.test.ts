import { describe, expect, it } from 'vitest'
import { prepareWatchWake } from '../watch-message'

function wakeFor(provider: 'github' | 'gitlab', url: string) {
  return prepareWatchWake({
    stateJson: null,
    pendingJson: JSON.stringify({ changes: [{ kind: 'merged' }], omittedComments: 0 }),
    ending: 'merged',
    commentOnlyWakes: 0,
    until: 'closed',
    request: { url, number: 12, title: 'Fix CI', provider },
  })
}

describe("a watch wake's request", () => {
  // Failed against named() in watch-message.ts, which wrote ` #${request.number}` on every host.
  it('names a GitLab merge request with !, and a GitHub pull request with #', () => {
    expect(wakeFor('gitlab', 'https://gitlab.com/acme/app/-/merge_requests/12')?.text).toContain(
      'merge request !12 "Fix CI"',
    )
    expect(wakeFor('github', 'https://github.com/acme/app/pull/12')?.text).toContain(
      'pull request #12 "Fix CI"',
    )
  })
})
