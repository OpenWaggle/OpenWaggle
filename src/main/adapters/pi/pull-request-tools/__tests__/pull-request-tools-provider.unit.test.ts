import { describe, expect, it } from 'vitest'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import {
  GITHUB_REPOSITORY,
  parsed,
  pullRequestToolsHarness,
} from './pull-request-tools.test-harness'

/*
 * The request a tool answers about, as its host writes it, and the provider that hosts it: a
 * GitLab merge request is `!3`, where GitHub and TanStack Source write `#3`, and the agent learns
 * which noun to use without guessing from the address.
 */

const GITLAB = { ...GITHUB_REPOSITORY, provider: 'gitlab' as const, host: 'gitlab.com' }
const GITLAB_URL = 'https://gitlab.com/acme/app/-/merge_requests/3'
const HEAD = 'abc1234'

function onGitlab() {
  return pullRequestToolsHarness({
    resolveRemote: () => GITLAB,
    driver: { id: 'gitlab', detail: async () => ok(detail({ headCommit: HEAD })) },
  })
}

describe('the provider and sign of the request a tool answers about', () => {
  it('writes a GitLab merge request with ! and names gitlab', async () => {
    const { run } = onGitlab()

    const result = await run('pull_request_read', { url: GITLAB_URL })

    expect(parsed(result)).toMatchObject({ request: 'acme/app!3', provider: 'gitlab' })
  })

  it('names a GitLab merge request with ! when its head moved', async () => {
    const { run } = onGitlab()

    const result = await run('pull_request_merge', {
      url: GITLAB_URL,
      expectedHeadCommit: 'fffffff',
    })

    expect(result).toMatchObject({
      isError: true,
      text: expect.stringContaining('The head of acme/app!3 is abc1234, not fffffff'),
    })
  })

  it('keeps # and names github for a GitHub pull request', async () => {
    const { run } = pullRequestToolsHarness()

    const result = await run('pull_request_read', { number: 7 })

    expect(parsed(result)).toMatchObject({ request: 'acme/app#7', provider: 'github' })
  })
})
