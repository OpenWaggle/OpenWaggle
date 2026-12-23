import { SessionId } from '@shared/types/brand'
import type {
  LinkedChangeRequest,
  LinkedChangeRequestSource,
} from '@shared/types/linked-change-request'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  details,
  lifecycleMocks,
  registeredHandler,
  resetLifecycleHandlers,
} from './git-handler-change-request-lifecycle.test-harness'

/** A link of Session `session-a`, read once with this title. */
function link(url: string, source: LinkedChangeRequestSource, linkedAt: number, title: string) {
  const identity = linkedChangeRequestIdentityFromUrl(url)
  if (!identity) throw new Error(`Not a request URL: ${url}`)
  const value: LinkedChangeRequest = {
    sessionId: SessionId('session-a'),
    key: linkedChangeRequestKey(identity),
    identity,
    source,
    linkedAt,
    snapshot: {
      title,
      state: 'open',
      headRef: 'head',
      baseRef: 'main',
      checks: null,
      reviewDecision: null,
      unresolvedCommentCount: null,
      updatedAt: null,
      readAt: linkedAt,
    },
    watch: null,
  }
  return value
}

function linksAre(...links: LinkedChangeRequest[]) {
  lifecycleMocks.listLinks.mockReturnValue(Effect.succeed(links))
}

function detailsAre(url: string, title: string) {
  const reference = url.split('/').at(-1) ?? ''
  lifecycleMocks.getChangeRequestDetails.mockResolvedValue({
    ok: true,
    changeRequest: details({ url, reference, title }),
  })
}

function openPanel(url: string) {
  return registeredHandler('git:change-request:panel')?.({}, 'session-a', '/repo/session-a', url)
}

const HAND_LINKED = 'https://github.com/o/r/pull/30'

describe('the inspector and the requests a Session links', () => {
  beforeEach(resetLifecycleHandlers)

  it('opens a request the Session links by hand, which it neither created nor works on', async () => {
    linksAre(link(HAND_LINKED, 'person', 1, 'Linked by hand'))
    detailsAre(HAND_LINKED, 'Linked by hand')

    await expect(openPanel(HAND_LINKED)).resolves.toMatchObject({
      ok: true,
      snapshot: { selected: { reference: '30', title: 'Linked by hand' } },
    })
  })

  it('still refuses a request the Session does not link, before reading it', async () => {
    linksAre(link(HAND_LINKED, 'person', 1, 'Linked by hand'))

    await expect(openPanel('https://github.com/o/r/pull/31')).resolves.toEqual({
      ok: false,
      code: 'invalid-target',
      message: 'This change request does not belong to the opened Session.',
    })
    expect(lifecycleMocks.getChangeRequestDetails).not.toHaveBeenCalled()
  })

  it('opens a linked request in a repository the working tree does not push to', async () => {
    const elsewhere = 'https://github.com/x/y/pull/5'
    linksAre(link(elsewhere, 'agent-tool', 1, 'Elsewhere'))
    detailsAre(elsewhere, 'Elsewhere')

    await expect(openPanel(elsewhere)).resolves.toMatchObject({
      ok: true,
      snapshot: { selected: { url: elsewhere, reference: '5' } },
    })
  })

  it('lists the linked requests in the picker, main first, then the other owned ones', async () => {
    const agentLinked = 'https://github.com/o/r/pull/32'
    linksAre(
      link(HAND_LINKED, 'person', 1, 'Linked by hand'),
      link(agentLinked, 'agent-tool', 2, 'Linked by the agent'),
    )
    detailsAre(HAND_LINKED, 'Linked by hand, read now')

    // The agent's link is the main request: the Session created it, the person only linked 30.
    await expect(openPanel(HAND_LINKED)).resolves.toMatchObject({
      ok: true,
      snapshot: {
        changeRequests: [
          { title: 'Linked by the agent' },
          { title: 'Linked by hand, read now' },
          { title: 'Feature' },
          { title: 'Second' },
        ],
      },
    })
  })
})
