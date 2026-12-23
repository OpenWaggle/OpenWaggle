import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { expect, it, vi } from 'vitest'

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }))

vi.mock('../../adapters/pi/pull-request-tools/pull-request-tools-extension', async (original) => ({
  ...(await original<
    typeof import('../../adapters/pi/pull-request-tools/pull-request-tools-extension')
  >()),
  loadPullRequestTools: () => Promise.reject(new Error('pull-request-tools-module.js is missing')),
}))
vi.mock('../../logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../logger')>()
  return {
    ...original,
    createLogger: (namespace: string) => ({
      ...original.createLogger(namespace),
      warn: (message: string, data?: object) => warn(namespace, message, data),
    }),
  }
})

import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../../adapters/source-control/github-change-requests/github-change-requests-module'
import { dispatchHostUiLinkedChangeRequestOperation } from '../host-ui-linked-change-request-dispatcher'

const URL = 'https://github.com/acme/app/pull/7'

/**
 * A window's read of a request's section answers "unavailable" when the pull request tools'
 * module cannot load, and the Host log keeps why: the catch used to drop the cause.
 */
it("logs why a window's read of a change request failed, and answers as before", async () => {
  const effect = dispatchHostUiLinkedChangeRequestOperation('change-request:read', [
    { url: URL },
    'checks',
  ])

  await expect(
    Effect.runPromise(fromAny<Effect.Effect<unknown>, typeof effect>(effect)),
  ).resolves.toEqual({
    section: 'checks',
    outcome: { ok: false, code: 'unknown', message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE },
  })
  expect(warn).toHaveBeenCalledWith(
    'linked-change-requests',
    "Failed to read a change request's section for a window",
    { url: URL, section: 'checks', error: 'pull-request-tools-module.js is missing' },
  )
})
