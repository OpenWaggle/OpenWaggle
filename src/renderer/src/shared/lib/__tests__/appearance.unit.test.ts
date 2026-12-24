import { describe, expect, it } from 'vitest'
import { appearanceForChoice } from '../appearance'

describe('appearanceForChoice', () => {
  it.each([
    ['system', true, 'dark'],
    ['system', false, 'light'],
    ['light', true, 'light'],
    ['dark', false, 'dark'],
  ] as const)('%s, with the system dark %s, shows %s', (choice, systemIsDark, shown) => {
    expect(appearanceForChoice(choice, systemIsDark)).toBe(shown)
  })
})
