import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { railWorld, stubMotionPreference, TURN_HEIGHT } from './prompt-rail-dom.fixtures'

/**
 * The prompt rail's own state (ADR 0075): which markers are lit, and when the rail is shown. It
 * writes the markers directly, so these read the DOM it wrote rather than a render.
 */
describe('PromptRail', () => {
  beforeEach(() => stubMotionPreference(false))

  afterEach(() => {
    document.body.replaceChildren()
    vi.unstubAllGlobals()
  })

  describe('turns in view', () => {
    it('lights the marker of each turn the viewport shows', () => {
      const world = railWorld({ prompts: 6 })
      expect(world.lit()).toEqual([0])

      // The end of the first reply, the second prompt and the start of its reply.
      world.scrollTo(700)

      expect(world.lit()).toEqual([0, 1])
    })

    it('keeps a turn lit while its long reply is all that is in view', () => {
      const world = railWorld({ prompts: 6 })

      world.scrollTo(2 * TURN_HEIGHT + 300)

      expect(world.lit()).toEqual([2])
    })

    it('does not light the turn that ends on the line a prompt lands on', () => {
      const world = railWorld({ prompts: 6 })

      // Where a jump to the fourth prompt leaves it: 24px down, the third reply ending above it.
      world.scrollTo(3 * TURN_HEIGHT - 24)

      expect(world.lit()).toEqual([3])
    })

    it('writes only the markers whose state changed', () => {
      const world = railWorld({ prompts: 6 })
      const observer = new MutationObserver(() => {})
      observer.observe(world.list, { attributes: true, subtree: true })

      world.scrollTo(700)
      const changed = observer.takeRecords().map((record) => record.target)
      world.scrollTo(720)

      // A scroll re-reads the transcript on every frame; most frames change nothing.
      expect(changed).toEqual([world.marker(1)])
      expect(observer.takeRecords()).toEqual([])
      observer.disconnect()
    })

    it('keeps what it showed when no mounted row tells which turn is in view', () => {
      const world = railWorld({ prompts: 6 })
      world.scrollTo(700)

      world.content.replaceChildren()
      world.rail.refresh()

      expect(world.lit()).toEqual([0, 1])
    })

    it('lights by the new positions when prompts are loaded above', () => {
      const world = railWorld({ prompts: 6 })
      world.scrollTo(700)
      const older = ['message:older-0', 'message:older-1']
      world.list.prepend(document.createElement('button'), document.createElement('button'))

      world.rail.setItems([...older, ...world.keys])

      expect(world.lit()).toEqual([2, 3])
    })

    it('scrolls a rail too long for its height to the turns in view', () => {
      const world = railWorld({ prompts: 20, listHeight: 50 })

      world.scrollTo(12 * TURN_HEIGHT + 300)

      // Marker 12 ends 130px down a list that shows 50px.
      expect(world.list.scrollTop).toBe(80)
    })

    it('lists prompts the Host still holds, lit once their rows are loaded', () => {
      const world = railWorld({ prompts: 6, unmounted: 2 })

      // The first mounted row is the third prompt's.
      expect(world.lit()).toEqual([2])
      expect(world.list.children).toHaveLength(6)
    })
  })

  describe('keyboard', () => {
    it('is one tab stop, at the first turn in view', () => {
      const world = railWorld({ prompts: 6 })
      expect(world.tabStops()).toEqual([0])

      world.scrollTo(3 * TURN_HEIGHT + 300)

      expect(world.tabStops()).toEqual([3])
    })

    it('is reached at the newest prompt before any turn is known to be in view', () => {
      const world = railWorld({ prompts: 6, unmounted: 6 })

      expect(world.tabStops()).toEqual([5])
    })
  })

  describe('visibility', () => {
    it('is shown where the conversation leaves a gutter for it', () => {
      const world = railWorld({ prompts: 6 })

      expect(world.view.setShown).toHaveBeenLastCalledWith(true)
    })

    it('hides when the gutter closes, with its preview, and returns when it opens', () => {
      const world = railWorld({ prompts: 6 })

      // A narrow window, or a docked Session Summary, brings the conversation to the panel edge.
      world.setGutter(20)
      expect(world.view.setShown).toHaveBeenLastCalledWith(false)
      expect(world.view.setActive).toHaveBeenLastCalledWith(null)

      world.setGutter(28)
      expect(world.view.setShown).toHaveBeenLastCalledWith(true)
    })

    it('tells React only when the answer changes', () => {
      const world = railWorld({ prompts: 6 })
      world.view.setShown.mockClear()

      world.scrollTo(700)
      world.scrollTo(1400)

      expect(world.view.setShown).not.toHaveBeenCalled()
    })
  })

  describe('following the transcript', () => {
    function frames() {
      const pending: FrameRequestCallback[] = []
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
        pending.push(callback),
      )
      vi.stubGlobal('cancelAnimationFrame', () => pending.splice(0))
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe() {}
          disconnect() {}
        },
      )
      const run = () => {
        for (const callback of pending.splice(0)) callback(0)
      }
      return { pending, run }
    }

    it('reads the transcript once a frame however many scroll events arrive', () => {
      const frame = frames()
      const world = railWorld({ prompts: 6 })
      world.rail.connect()
      frame.run()

      world.scroller.scrollTop = 700
      for (let event = 0; event < 5; event += 1) world.scroller.dispatchEvent(new Event('scroll'))

      expect(frame.pending).toHaveLength(1)
      expect(world.lit()).toEqual([0])
      frame.run()
      expect(world.lit()).toEqual([0, 1])
    })

    // Regression: it watched the content column, whose end space the viewport resizes in its own
    // ResizeObserver callback, so Chromium logged "ResizeObserver loop" as replies arrived.
    it('watches the scroller and the rows, not the end space below them', () => {
      frames()
      const watched: Element[] = []
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe(target: Element) {
            watched.push(target)
          }
          disconnect() {}
        },
      )
      const world = railWorld({ prompts: 2 })

      world.rail.connect()

      expect(watched).toEqual([world.scroller, world.transcript.rows])
      // The scroller holds it too, but a scroll viewport's box does not follow what it scrolls.
      expect(world.transcript.rows.contains(world.endSpace)).toBe(false)
    })

    it('stops when disconnected', () => {
      const frame = frames()
      const world = railWorld({ prompts: 6 })
      const disconnect = world.rail.connect()
      frame.run()

      disconnect?.()
      world.scroller.dispatchEvent(new Event('scroll'))

      expect(frame.pending).toHaveLength(0)
    })
  })
})
