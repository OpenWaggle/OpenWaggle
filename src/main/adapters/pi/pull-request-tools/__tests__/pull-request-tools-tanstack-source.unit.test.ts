import { describe, expect, it } from 'vitest'
import { GITHUB_REPOSITORY, pullRequestToolsHarness } from './pull-request-tools.test-harness'

const SOURCE = {
  ...GITHUB_REPOSITORY,
  provider: 'tanstack-source' as const,
  host: 'source.tanstack.com',
}

describe('the pull request tools on TanStack Source', () => {
  // pull-request-tool-target.ts refused every TanStack Source address before it asked the
  // settings which provider runs the host.
  it('takes a TanStack Source address and says the host has no driver yet', async () => {
    const { run, driver, backend } = pullRequestToolsHarness({ resolveRemote: () => SOURCE })

    const result = await run('pull_request_read', {
      url: 'https://source.tanstack.com/@acme/app/pull/3',
    })

    expect(backend.resolveRemoteRepository).toHaveBeenCalledWith(
      expect.any(String),
      'https://source.tanstack.com/acme/app.git',
    )
    expect(result).toMatchObject({
      isError: true,
      text: expect.stringContaining(
        'OpenWaggle cannot read TanStack Source requests on source.tanstack.com yet.',
      ),
    })
    expect(driver.detail).not.toHaveBeenCalled()
  })
})
