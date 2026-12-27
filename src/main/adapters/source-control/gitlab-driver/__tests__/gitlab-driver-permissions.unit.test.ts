import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import { fakeGlab, mergeRequestData, TARGET } from './gitlab-driver-fixtures'

/*
 * gitlab-driver-permissions.ts offered "Delete branch" on a merged request whose source branch
 * was already deleted: it checked only the right to remove the branch, not that it still exists.
 */

async function actionsOf(state: string, sourceBranchExists: boolean) {
  const fake = fakeGlab([
    mergeRequestData({
      state,
      draft: false,
      squashOnMerge: false,
      squashReadOnly: false,
      autoMergeEnabled: false,
      sourceBranchExists,
      userPermissions: {
        canMerge: true,
        canApprove: false,
        createNote: true,
        pushToSourceBranch: true,
        removeSourceBranch: true,
        updateMergeRequest: true,
      },
    }),
  ])
  const { driver } = createGitlabChangeRequests({ glab: fake.glab })
  const read = await driver.permissions?.(TARGET)
  return read?.ok ? read.value.actions : null
}

describe('GitLab branch actions', () => {
  it('offers to delete the source branch of a merged or closed request while it exists', async () => {
    expect(await actionsOf('merged', true)).toEqual(['delete-branch'])
    expect(await actionsOf('closed', true)).toEqual(['reopen', 'delete-branch'])
  })

  it('does not offer to delete a source branch that is already gone', async () => {
    expect(await actionsOf('merged', false)).toEqual([])
    expect(await actionsOf('closed', false)).toEqual(['reopen'])
  })
})
