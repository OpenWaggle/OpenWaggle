import { describe, expect, it } from 'vitest'
import { firstRunPrompts, isSampleProjectPath } from '../first-run-prompts'

describe('isSampleProjectPath', () => {
  it.each([
    ['/Users/ada/code/shop', false],
    ['/Users/ada/code/openwaggle-sample', false],
    ['/Users/ada/Library/Application Support/openwaggle/sample-projects/openwaggle-sample', true],
    ['C:\\Users\\ada\\AppData\\Roaming\\openwaggle\\sample-projects\\openwaggle-sample', true],
  ])('reads %s as the sample project: %s', (projectPath, sample) => {
    expect(isSampleProjectPath(projectPath)).toBe(sample)
  })
})

describe('firstRunPrompts', () => {
  it('first asks the sample project for the bug its README describes', () => {
    const [first] = firstRunPrompts('/data/openwaggle/sample-projects/openwaggle-sample')
    expect(first).toContain('src/cart.js')
  })

  it("asks for a tour of the person's own project first", () => {
    const [first] = firstRunPrompts('/Users/ada/code/shop')
    expect(first).toMatch(/^Give me a short tour/u)
  })
})
