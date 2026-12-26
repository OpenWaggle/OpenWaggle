import { describe, expect, it } from 'vitest'
import { createPullRequestNodeIds } from '../github-driver-node-ids'
import { json } from '../../github-api/__tests__/github-api-fake-server'
import { data, detailRow, githubDriver, graphqlBody, HEAD, TARGET } from './github-driver-fixtures'

/* A write names its pull request by the node id the driver already read (a title save, #702). */

const ACK = { clientMutationId: null }

function operations(requests: Parameters<typeof graphqlBody>[0][]) {
  return requests.map((request) => graphqlBody(request).operationName)
}

describe('GitHub pull request node ids', () => {
  it('edits a request it has read in one request, with the id the read gave', async () => {
    const { driver, requests } = githubDriver([
      data({ repository: { pullRequest: detailRow() } }),
      data({ updatePullRequest: ACK }),
    ])

    await driver.detail(TARGET)
    const outcome = await driver.update?.(TARGET, { title: 'Better title' })

    expect(outcome).toMatchObject({ ok: true })
    expect(operations(requests)).toEqual(['PullRequestDetail', 'UpdatePullRequest'])
    expect(graphqlBody(requests[1]).variables).toEqual({
      id: detailRow().id,
      title: 'Better title',
    })
  })

  it('reads the id once for a request it has not read, then writes in one request', async () => {
    const { driver, requests } = githubDriver([
      data({ repository: { pullRequest: { id: 'PR_kwDOAAAB', headRefOid: HEAD } } }),
      data({ addComment: ACK }),
      data({ addComment: ACK }),
    ])

    await driver.comment?.(TARGET, 'One')
    await driver.comment?.(TARGET, 'Two')
    await driver.comment?.({ ...TARGET, number: 8 }, 'Elsewhere')

    expect(operations(requests)).toEqual([
      'PullRequestId',
      'AddComment',
      'AddComment',
      'PullRequestId',
    ])
    expect(graphqlBody(requests[2]).variables).toMatchObject({ id: 'PR_kwDOAAAB' })
  })

  // github-driver-mutation.ts sent a remembered id GitHub no longer resolved, and answered not-found.
  it('drops a remembered id GitHub no longer finds, and writes once more with the id read again', async () => {
    const gone = () =>
      json({
        data: null,
        errors: [{ type: 'NOT_FOUND', path: ['updatePullRequest'], message: 'Could not resolve.' }],
      })
    const { driver, requests } = githubDriver([
      data({ repository: { pullRequest: detailRow() } }),
      gone,
      data({ repository: { pullRequest: { id: 'PR_moved', headRefOid: HEAD } } }),
      data({ updatePullRequest: ACK }),
    ])

    await driver.detail(TARGET)
    const outcome = await driver.update?.(TARGET, { title: 'Better title' })

    expect(outcome).toMatchObject({ ok: true })
    expect(operations(requests)).toEqual([
      'PullRequestDetail',
      'UpdatePullRequest',
      'PullRequestId',
      'UpdatePullRequest',
    ])
    expect(graphqlBody(requests[3]).variables).toMatchObject({ id: 'PR_moved' })
  })

  it('keeps at most 256 ids, dropping the oldest, keyed by host and request', () => {
    const ids = createPullRequestNodeIds()
    ids.remember('github.com', TARGET, 'first')
    for (let number = 100; number < 356; number += 1) {
      ids.remember('github.com', { ...TARGET, number }, `id-${String(number)}`)
    }

    expect(ids.get('github.com', TARGET)).toBeNull()
    expect(ids.get('github.com', { ...TARGET, number: 355 })).toBe('id-355')
    expect(ids.get('ghe.acme.io', { ...TARGET, number: 355 })).toBeNull()
  })

  // github-driver-node-ids.ts read an id without refreshing it, so the cache dropped the oldest
  // written, however recently a write had used it.
  it('drops the id used longest ago, not the one remembered first', () => {
    const ids = createPullRequestNodeIds()
    for (let number = 1; number <= 256; number += 1) {
      ids.remember('github.com', { ...TARGET, number }, `id-${String(number)}`)
    }
    expect(ids.get('github.com', { ...TARGET, number: 1 })).toBe('id-1')
    ids.remember('github.com', { ...TARGET, number: 257 }, 'id-257')

    expect(ids.get('github.com', { ...TARGET, number: 1 })).toBe('id-1')
    expect(ids.get('github.com', { ...TARGET, number: 2 })).toBeNull()
  })
})
