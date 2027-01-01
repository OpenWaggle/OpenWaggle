import { describe, expect, it } from 'vitest'
import {
  monogramWidth,
  PROJECT_HUE_COUNT,
  projectHueIndex,
  projectMonogram,
} from '../project-monogram'

describe('projectMonogram', () => {
  it.each([
    // Two or more capitals: the first two.
    ['TC-mapping', 'TC'],
    ['CLUB', 'CL'],
    ['OpenWaggle', 'OW'],
    ['my-NewProject', 'NP'],
    // Exactly one capital falls through to the words rule.
    ['gosafe-Api', 'GA'],
    // Two or more words: the first letter of the first two.
    ['project-knowledge', 'PK'],
    ['club-pi-extensions', 'CP'],
    ['3d-viewer', '3V'],
    ['@scope/pkg', 'SP'],
    ['my_project.name', 'MP'],
    ['my project', 'MP'],
    // One word: its first two letters; one capital stays a single word.
    ['gosafe', 'GO'],
    ['myApp', 'MY'],
    ['x', 'X'],
    ['Zed', 'ZE'],
    ['3d', '3D'],
    // Symbols are dropped, always capitals.
    ['--weird--', 'WE'],
    ['(app)', 'AP'],
    ['émile-ünder', 'ÉÜ'],
    ['', ''],
    ['---', ''],
  ])('shows %j as %j', (name, expected) => {
    expect(projectMonogram(name)).toBe(expected)
  })
})

describe('projectHueIndex', () => {
  it('is the same for one path every time and always one of the hues', () => {
    const path = '/Users/me/Projects/OpenWaggle'

    expect(projectHueIndex(path)).toBe(projectHueIndex(path))
    for (const sample of [path, '/a', '/b/c', '', 'C:\\work\\app']) {
      const hue = projectHueIndex(sample)
      expect(Number.isInteger(hue)).toBe(true)
      expect(hue).toBeGreaterThanOrEqual(0)
      expect(hue).toBeLessThan(PROJECT_HUE_COUNT)
    }
  })

  it('spreads paths over every hue', () => {
    const hues = new Set(
      Array.from({ length: 200 }, (_, index) => projectHueIndex(`/work/project-${String(index)}`)),
    )

    expect(hues.size).toBe(PROJECT_HUE_COUNT)
  })

  it.each([
    ['MC', 'wide'],
    ['OW', 'wide'],
    ['WW', 'wider'],
    ['MW', 'wider'],
    ['AL', 'normal'],
    ['M', 'normal'],
    ['', 'normal'],
  ])('fits %s to its tile as %s', (letters, width) => {
    expect(monogramWidth(letters)).toBe(width)
  })
})
