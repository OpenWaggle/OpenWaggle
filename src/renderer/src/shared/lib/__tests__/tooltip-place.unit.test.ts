import { describe, expect, it } from 'vitest'
import { placeTooltip } from '../tooltip-place'

const ROOM = { width: 1000, height: 600 }
const TOOLTIP = { width: 100, height: 20 }

function box(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height }
}

const BASE = {
  tooltip: TOOLTIP,
  room: ROOM,
  pointer: { x: 0, y: 0 },
  stacked: false,
  avoid: [],
}

describe('placeTooltip', () => {
  it('goes under the element, centred on it', () => {
    expect(placeTooltip({ ...BASE, anchor: box(400, 100, 20, 20) })).toEqual({
      left: 360,
      top: 126,
    })
  })

  it('goes above an element at the bottom of the window', () => {
    expect(placeTooltip({ ...BASE, anchor: box(400, 570, 20, 20) })).toEqual({
      left: 360,
      top: 544,
    })
  })

  it('stays inside the window at its edges', () => {
    expect(placeTooltip({ ...BASE, anchor: box(980, 100, 20, 20) }).left).toBe(892)
    expect(placeTooltip({ ...BASE, anchor: box(0, 100, 20, 20) }).left).toBe(8)
  })

  it('follows the pointer along a wide element', () => {
    const anchor = box(0, 100, 900, 20)
    expect(placeTooltip({ ...BASE, anchor, pointer: { x: 700, y: 110 } }).left).toBe(650)
    expect(placeTooltip({ ...BASE, anchor, pointer: null }).left).toBe(400)
  })

  it('stays by the pointer on a tall element', () => {
    const anchor = box(300, 50, 100, 400)
    expect(placeTooltip({ ...BASE, anchor, pointer: { x: 350, y: 200 } })).toEqual({
      left: 300,
      top: 220,
    })
  })

  it('goes beside a list row, so it does not cover the next one', () => {
    const anchor = box(0, 100, 260, 30)
    expect(placeTooltip({ ...BASE, anchor, stacked: true })).toEqual({ left: 266, top: 105 })
  })

  it('goes on the left of a stacked element at the right edge of the window', () => {
    const anchor = box(960, 100, 32, 32)
    expect(placeTooltip({ ...BASE, anchor, stacked: true })).toEqual({ left: 854, top: 106 })
  })

  it('goes under a stacked element with no room beside it', () => {
    const anchor = box(50, 100, 900, 30)
    const pointer = { x: 800, y: 110 }
    expect(placeTooltip({ ...BASE, anchor, pointer, stacked: true })).toEqual({
      left: 750,
      top: 136,
    })
  })

  it('goes above an element whose tooltip a native view would paint over', () => {
    const avoid = [box(200, 125, 800, 400)]
    expect(placeTooltip({ ...BASE, anchor: box(400, 100, 20, 20), avoid }).top).toBe(74)
  })
})
