import { SessionId } from '@shared/types/brand'
import type {
  LinkedChangeRequest,
  LinkedChangeRequestIdentity,
} from '@shared/types/linked-change-request'
import { describe, expect, it } from 'vitest'
import { mainLinkedChangeRequest } from '../linked-change-request-summary'

function linkOf(key: string, identity: Partial<LinkedChangeRequestIdentity>, linkedAt: number) {
  const link: LinkedChangeRequest = {
    sessionId: SessionId('s'),
    key,
    identity: {
      provider: 'github',
      host: 'github.com',
      owner: 'o',
      repository: 'r',
      number: 1,
      url: `https://github.com/o/r/pull/${key}`,
      ...identity,
    },
    source: 'branch',
    linkedAt,
    snapshot: null,
    watch: null,
  }
  return link
}

describe('the main linked change request', () => {
  it('passes over a newer link with no provider or no number for a request', () => {
    const request = linkOf('request', {}, 1)
    const noProvider = linkOf('no-provider', { provider: null }, 2)
    const noNumber = linkOf('no-number', { number: null }, 3)

    expect(mainLinkedChangeRequest([request, noProvider, noNumber])?.key).toBe('request')
  })
})
