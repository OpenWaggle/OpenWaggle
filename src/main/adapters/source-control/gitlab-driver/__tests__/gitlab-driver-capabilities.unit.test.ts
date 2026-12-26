import type { ChangeRequestDriver } from '../../../../ports/change-request-driver'
import { describe, expect, it } from 'vitest'
import { capabilityGaps } from '../../../../services/source-control/change-request-service-registry'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { fakeGlab, REPOSITORY, summaryNode, mergeRequestData } from './gitlab-driver-fixtures'

/** Each optional method, and whether the driver's capabilities say it is on. */
const METHOD_FLAGS: readonly (readonly [
  keyof ChangeRequestDriver,
  (driver: ChangeRequestDriver) => boolean,
])[] = [
  ['listInvolvingViewer', (driver) => driver.capabilities.hostWideList],
  ['activity', (driver) => driver.capabilities.activity],
  ['checks', (driver) => driver.capabilities.checks],
  ['checkLogs', (driver) => driver.capabilities.checkLogs],
  ['rerunChecks', (driver) => driver.capabilities.rerunChecks],
  ['diffFiles', (driver) => driver.capabilities.diff],
  ['filePatch', (driver) => driver.capabilities.diff],
  ['diffFilesAtCommit', (driver) => driver.capabilities.diffAtCommit],
  ['filePatchAtCommit', (driver) => driver.capabilities.diffAtCommit],
  ['image', (driver) => driver.capabilities.images],
  ['commits', (driver) => driver.capabilities.commits],
  ['fileContents', (driver) => driver.capabilities.fileContents],
  ['viewedFiles', (driver) => driver.capabilities.viewedFilesOnHost],
  ['setViewedFiles', (driver) => driver.capabilities.viewedFilesOnHost],
  ['permissions', (driver) => driver.capabilities.viewerPermissions],
  ['runAction', (driver) => driver.capabilities.actions.length > 0],
  ['update', (driver) => driver.capabilities.edit],
  ['comment', (driver) => driver.capabilities.comment],
  ['updateComment', (driver) => driver.capabilities.editComment],
  ['replyToThread', (driver) => driver.capabilities.threadReplies],
  ['setThreadResolved', (driver) => driver.capabilities.resolveThreads],
  ['setReaction', (driver) => driver.capabilities.reactions],
  ['submitReview', (driver) => driver.capabilities.reviewVerdicts.length > 0],
  ['reviewerCandidates', (driver) => driver.capabilities.reviewers],
  ['setReviewers', (driver) => driver.capabilities.reviewers],
  ['labelCandidates', (driver) => driver.capabilities.labels],
  ['setLabels', (driver) => driver.capabilities.labels],
  ['create', (driver) => driver.capabilities.create],
  ['checkout', (driver) => driver.capabilities.checkout],
  ['defaultBranch', (driver) => driver.capabilities.defaultBranch],
  ['findForBranch', (driver) => driver.capabilities.branchLookup],
  ['forkParent', (driver) => driver.capabilities.forkLookups],
  ['findForForkHead', (driver) => driver.capabilities.forkLookups],
  ['subscribeEvents', (driver) => driver.capabilities.liveEvents],
]

describe('GitLab capabilities', () => {
  const { driver } = createGitlabChangeRequests({ glab: fakeGlab([]).glab })

  it('declares exactly the methods it implements', () => {
    expect(capabilityGaps(driver)).toEqual([])
    const offButPresent = METHOD_FLAGS.filter(
      ([method, on]) => driver[method] !== undefined && !on(driver),
    )
    expect(offButPresent.map(([method]) => method)).toEqual([])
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
