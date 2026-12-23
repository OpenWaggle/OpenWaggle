import '../../install-node-platform-services'
import { describe, expect, it } from 'vitest'
import { isPiWaggleRemoved, piWaggleRemovals } from '@openwaggle/pi-waggle/preset-storage'
import { withRemoved } from '../waggle-settings-paths'

const KEY = 'removed'
const LABEL = 'waggle.json: "sequential"'

describe('waggle.json removal records (ADR 0103)', () => {
  it('reads the records of a section and ignores anything else in the list', () => {
    const records = piWaggleRemovals(
      {
        [KEY]: [
          { id: 'a', fingerprint: 1 },
          'bare-id',
          { id: 'b' },
          { id: 3, fingerprint: 3 },
          null,
          { id: 'c', fingerprint: '4' },
        ],
      },
      KEY,
    )

    expect([...records]).toEqual([['a', 1]])
    expect(piWaggleRemovals(undefined, KEY).size).toBe(0)
    expect(piWaggleRemovals([1], KEY).size).toBe(0)
    expect(piWaggleRemovals({ [KEY]: 'a' }, KEY).size).toBe(0)
  })

  it('hides an entry only while its updatedAt is the one that was removed', () => {
    const records = piWaggleRemovals(withRemoved({}, KEY, { id: 'a', updatedAt: 5 }, LABEL), KEY)

    expect(isPiWaggleRemoved(records, { id: 'a', updatedAt: 5 })).toBe(true)
    expect(isPiWaggleRemoved(records, { id: 'a', updatedAt: 6 })).toBe(false)
    expect(isPiWaggleRemoved(records, { id: 'b', updatedAt: 5 })).toBe(false)
  })

  it('adds a record, replaces the one of the same id and keeps the section’s other keys', () => {
    const first = withRemoved({ presets: [], extra: 1 }, KEY, { id: 'a', updatedAt: 1 }, LABEL)
    const second = withRemoved(first, KEY, { id: 'b', updatedAt: 2 }, LABEL)
    const third = withRemoved(second, KEY, { id: 'a', updatedAt: 3 }, LABEL)

    expect(third).toEqual({
      presets: [],
      extra: 1,
      [KEY]: [
        { id: 'a', fingerprint: 3 },
        { id: 'b', fingerprint: 2 },
      ],
    })
  })

  it('refuses a section that is present and not an object', () => {
    for (const section of [[1], 'text', 7, null, true]) {
      expect(() => withRemoved(section, KEY, { id: 'a', updatedAt: 1 }, LABEL)).toThrow(
        `${LABEL} is not an object, so it was left as it is.`,
      )
    }
  })
})
