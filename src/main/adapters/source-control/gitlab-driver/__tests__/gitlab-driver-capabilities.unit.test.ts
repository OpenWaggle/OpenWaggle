import { describe, expect, it } from 'vitest'
import { capabilityGaps } from '../../../../services/source-control/change-request-service-registry'
import { methodsDeclaredOff } from '../../../../services/source-control/__tests__/driver-method-flags.test-support'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { fakeGlab, REPOSITORY, summaryNode, mergeRequestData } from './gitlab-driver-fixtures'

describe('GitLab capabilities', () => {
  const { driver } = createGitlabChangeRequests({ glab: fakeGlab([]).glab })

  it('declares exactly the methods it implements', () => {
    expect(capabilityGaps(driver)).toEqual([])
    expect(methodsDeclaredOff(driver)).toEqual([])
  })

  it('leaves off what GitLab or the contract cannot give through glab api', () => {
    expect(driver.capabilities).toMatchObject({
      images: false,
      viewedFilesOnHost: false,
      checkout: false,
      liveEvents: false,
      mergeMethods: ['merge', 'squash'],
      updateBranchMethods: ['rebase'],
      reviewVerdicts: ['comment', 'approve'],
    })
  })

  it('lists across the host, applying the filters currentUser lists take', () => {
    expect(driver.capabilities).toMatchObject({
      hostWideList: true,
      hostListFilters: ['draft', 'labels'],
    })
  })

  it('leaves checkout to glab mr checkout on the CLI port, and needs no working tree', async () => {
    expect(driver.checkout).toBeUndefined()
    expect(driver.needsCheckout).toBeUndefined()
    expect(driver.cachesReads).toBeUndefined()
    const fake = fakeGlab([mergeRequestData(summaryNode())])
    const reader = createGitlabChangeRequests({ glab: fake.glab }).driver
    expect(await reader.summary({ repository: REPOSITORY, number: 7 })).toMatchObject({ ok: true })
    expect(fake.calls[0]?.args).toContain('--hostname')
  })

  it('answers a failure, never a throw, when the runner throws', async () => {
    const throwing = createGitlabChangeRequests({
      glab: () => Promise.reject(new Error('spawn failed')),
    }).driver
    expect(await throwing.detail({ repository: REPOSITORY, number: 7 })).toMatchObject({
      ok: false,
      code: 'unknown',
    })
  })
})
