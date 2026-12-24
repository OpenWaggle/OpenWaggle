import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatchChangeRequestPageRead } from '../host-ui-change-request-page-channels'

/*
 * The Sidebar's figure and the list for a person with no connected host (#743):
 * host-ui-change-request-page-channels.ts loaded the pull request tools' module for every call.
 */

const loads = vi.hoisted(() => {
  const hosts: { readonly provider: string; readonly host: string }[] = []
  return { module: 0, hosts }
})

vi.mock('../../adapters/pi/pull-request-tools/pull-request-tools-extension', () => ({
  LIVE_PULL_REQUEST_TOOL_BACKEND: {},
  loadPullRequestTools: async () => {
    loads.module += 1
    return { runChangeRequestPageRead: () => Effect.succeed('read in the module') }
  },
}))

vi.mock('../../services/source-control/source-control-hosts-list', () => ({
  connectedChangeRequestHosts: async () => loads.hosts,
}))

vi.mock('../../services/source-control/source-control-runtime', () => ({
  sourceControlSettingsAccess: () => ({}),
}))

describe('the routing of the Pull requests page reads', () => {
  beforeEach(() => {
    loads.module = 0
    loads.hosts = []
  })

  it('answers the figure and the list empty, loading no module, with no connected host', async () => {
    const answers = await Effect.runPromise(
      Effect.all([
        dispatchChangeRequestPageRead('change-requests:figure', []),
        dispatchChangeRequestPageRead('change-requests:list', [{}]),
      ]),
    )

    expect(answers).toEqual([{ count: 0, capped: false, hosts: [] }, { hosts: [] }])
    expect(loads.module).toBe(0)
  })

  it('reads in the module once a host is connected, and for a request read always', async () => {
    loads.hosts = [{ provider: 'github', host: 'github.com' }]

    const figure = await Effect.runPromise(
      dispatchChangeRequestPageRead('change-requests:figure', []),
    )

    expect(figure).toBe('read in the module')
    loads.hosts = []
    await Effect.runPromise(dispatchChangeRequestPageRead('change-request:read', []))
    expect(loads.module).toBe(2)
  })
})
