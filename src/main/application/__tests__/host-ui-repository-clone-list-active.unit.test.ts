import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * A window that reconnects asks which background clones are active (#702 story 67). With the pull
 * request tools' module never loaded, none can be, so the answer must not load it.
 */

const loads = vi.hoisted(() => ({ module: 0 }))

vi.mock('../../adapters/pi/pull-request-tools/pull-request-tools-extension', () => ({
  LIVE_PULL_REQUEST_TOOL_BACKEND: {},
  loadPullRequestTools: async () => {
    loads.module += 1
    return {
      runChangeRequestPageChannel: () => Effect.succeed('ran in the module'),
    }
  },
}))

/** The module is mocked, so the services the real channel would need are never asked for. */
function runDispatched(effect: unknown) {
  return Effect.runPromise(fromAny<Effect.Effect<unknown>, unknown>(effect))
}

describe('listing active repository clones through the Host UI', () => {
  beforeEach(() => {
    loads.module = 0
    vi.resetModules()
  })

  it('answers none without loading the module while it has never loaded', async () => {
    const { dispatchHostUiChangeRequestPageOperation } =
      await import('../host-ui-change-request-page-channels')

    const answer = await runDispatched(
      dispatchHostUiChangeRequestPageOperation('change-requests:repository-clone', [
        { action: 'list-active' },
      ]),
    )

    expect(answer).toEqual({ clones: [] })
    expect(loads.module).toBe(0)
  })

  it('asks the module once it has loaded, and always for any other clone action', async () => {
    const { dispatchHostUiChangeRequestPageOperation } =
      await import('../host-ui-change-request-page-channels')

    const started = await runDispatched(
      dispatchHostUiChangeRequestPageOperation('change-requests:repository-clone', [
        { action: 'list-hosts' },
      ]),
    )
    const listed = await runDispatched(
      dispatchHostUiChangeRequestPageOperation('change-requests:repository-clone', [
        { action: 'list-active' },
      ]),
    )

    expect([started, listed]).toEqual(['ran in the module', 'ran in the module'])
    expect(loads.module).toBe(2)
  })
})
