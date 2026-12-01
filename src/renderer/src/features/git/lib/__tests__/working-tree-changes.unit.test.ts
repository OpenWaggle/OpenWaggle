import { WorkingPath } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { announceWorkingTreeChanged, onWorkingTreeChanged } from '../working-tree-changes'

/*
 * `git-store.commit` announces from a `finally`: a listener that threw replaced the commit's
 * result with its error and left the store committing.
 */
describe('announceWorkingTreeChanged', () => {
  it('keeps a throwing listener from the caller and from the listeners after it', () => {
    const heard: string[] = []
    const stopThrowing = onWorkingTreeChanged(() => {
      throw new Error('listener broke')
    })
    const stopHearing = onWorkingTreeChanged((workingPath) => heard.push(workingPath))

    expect(() => announceWorkingTreeChanged(WorkingPath('/repo'))).not.toThrow()
    stopThrowing()
    stopHearing()

    expect(heard).toEqual(['/repo'])
  })
})
