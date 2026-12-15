import { describe, expect, it } from 'vitest'
import { FIRST_RUN_PROMPTS, firstRunWorkspace } from '../first-run-prompts'

describe('firstRunWorkspace', () => {
  it.each([
    [null, 'chat'],
    ['/Users/ada/code/shop', 'project'],
    ['/Users/ada/code/openwaggle-sample', 'project'],
    [
      '/Users/ada/Library/Application Support/openwaggle/sample-projects/openwaggle-sample',
      'sample-project',
    ],
    [
      'C:\\Users\\ada\\AppData\\Roaming\\openwaggle\\sample-projects\\openwaggle-sample',
      'sample-project',
    ],
  ])('reads %s as %s', (projectPath, workspace) => {
    expect(firstRunWorkspace(projectPath)).toBe(workspace)
  })

  it('asks the sample project for the bug its README describes', () => {
    expect(FIRST_RUN_PROMPTS['sample-project']).toContain('src/cart.js')
  })
})
