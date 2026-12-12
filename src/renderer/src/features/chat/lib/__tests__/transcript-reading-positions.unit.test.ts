// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import {
  loadReadingPositions,
  readingPositionKey,
  rememberReadingPosition,
  saveReadingPositions,
  storedReadingPosition,
  storeReadingPosition,
} from '../transcript-reading-positions'
import { savedReadingPosition } from '../transcript-viewport-session'

describe('transcript reading positions', () => {
  afterEach(() => localStorage.clear())

  it('keeps separate positions per Session and branch', () => {
    expect(readingPositionKey('s1', 'b1')).not.toBe(readingPositionKey('s1', 'b2'))
    expect(readingPositionKey('s1', null)).toBe('s1:main')
  })

  it('round-trips row anchors and live-end markers', () => {
    const positions = new Map()
    rememberReadingPosition(positions, 's1:main', { key: 'message:m1', top: 42 })
    rememberReadingPosition(positions, 's2:main', null)
    saveReadingPositions(positions)

    expect([...loadReadingPositions()]).toEqual([
      ['s1:main', { key: 'message:m1', top: 42 }],
      ['s2:main', null],
    ])
  })

  // The main window and a Session pop-out both save positions.
  it('saves only the position a window changed, keeping what another window saved since', () => {
    storeReadingPosition('main-window:main', { key: 'message:a', top: 10 })
    // The pop-out saves its Session's position; the main window had read storage before that.
    storeReadingPosition('popped-out:main', { key: 'message:b', top: 20 })
    storeReadingPosition('main-window:main', { key: 'message:c', top: 30 })

    expect([...loadReadingPositions()]).toEqual([
      ['popped-out:main', { key: 'message:b', top: 20 }],
      ['main-window:main', { key: 'message:c', top: 30 }],
    ])
  })

  it('opens a Session where another window last left it, after this one first read', () => {
    expect(savedReadingPosition('popped-out:main')).toBeNull()
    // The pop-out's renderer writes storage; this window's viewport reads it as it mounts.
    localStorage.setItem(
      'openwaggle:transcript-reading-positions:v2',
      JSON.stringify([['popped-out:main', { key: 'message:b', top: 20 }]]),
    )
    expect(savedReadingPosition('popped-out:main')).toEqual({ key: 'message:b', top: 20 })
    expect(storedReadingPosition('popped-out:main')).toEqual({ key: 'message:b', top: 20 })
  })

  it('drops malformed entries rather than failing', () => {
    localStorage.setItem(
      'openwaggle:transcript-reading-positions:v2',
      JSON.stringify([['ok', { key: 'k', top: 1 }], ['bad', { key: 3 }], 'junk']),
    )
    expect([...loadReadingPositions()]).toEqual([['ok', { key: 'k', top: 1 }]])
  })

  it('evicts the least recently used positions beyond the cap', () => {
    const positions = new Map()
    for (let index = 0; index < 105; index += 1) {
      rememberReadingPosition(positions, `s${String(index)}:main`, null)
    }
    rememberReadingPosition(positions, 's0:main', { key: 'k', top: 0 })
    saveReadingPositions(positions)
    const loaded = loadReadingPositions()
    expect(loaded.size).toBe(100)
    expect(loaded.has('s0:main')).toBe(true)
    expect(loaded.has('s1:main')).toBe(false)
  })
})
