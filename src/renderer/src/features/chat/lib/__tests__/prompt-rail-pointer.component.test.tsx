import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { railWorld, stubMotionPreference, TURN_HEIGHT } from './prompt-rail-dom.fixtures'

/** What a pointer, the keyboard and the wheel do on the prompt rail (ADR 0075). */
describe('PromptRail input', () => {
  beforeEach(() => stubMotionPreference(false))

  afterEach(() => {
    document.documentElement.removeAttribute('data-motion')
    document.body.replaceChildren()
    vi.unstubAllGlobals()
  })

  describe('pointing', () => {
    it('grows the marker under the pointer and its three neighbours on each side', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onPointerMove(world.pointer(5))

      expect(world.active()).toEqual([5])
      expect(world.near()).toBe('--321-123---')
      // The preview sits beside the middle of the sixth 10px marker.
      expect(world.view.setActive).toHaveBeenLastCalledWith({ index: 5, top: 55 })
    })

    it('moves the marks with the pointer and clears them when it leaves', () => {
      const world = railWorld({ prompts: 12 })
      world.rail.handlers.onPointerMove(world.pointer(5))

      world.rail.handlers.onPointerMove(world.pointer(9))
      expect(world.active()).toEqual([9])
      expect(world.near()).toBe('------321-12')

      world.rail.handlers.onPointerLeave()
      expect(world.active()).toEqual([])
      expect(world.near()).toBe('------------')
      expect(world.view.setActive).toHaveBeenLastCalledWith(null)
    })

    it('names the preview as the description of the marker it is shown for', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onPointerMove(world.pointer(5))
      world.rail.handlers.onPointerMove(world.pointer(6))

      expect(world.marker(5)).not.toHaveAttribute('aria-describedby')
      expect(world.marker(6)).toHaveAttribute('aria-describedby', 'rail-preview')
    })

    it('holds a long rail still under the pointer, and shows the turns in view after', () => {
      const world = railWorld({ prompts: 20, listHeight: 50 })
      world.rail.handlers.onPointerMove(world.pointer(2))

      // The marker being pointed at must not slide out from under the pointer.
      world.scrollTo(12 * TURN_HEIGHT + 300)
      expect(world.list.scrollTop).toBe(0)

      world.rail.handlers.onPointerLeave()
      expect(world.list.scrollTop).toBe(80)
    })
  })

  describe('hiding', () => {
    it('forgets a pointer that was over the rail when it hid', () => {
      const world = railWorld({ prompts: 20, listHeight: 50 })
      world.rail.handlers.onPointerMove(world.pointer(2))

      // The gutter closed under the pointer: the list unmounts and sends no pointerleave.
      world.rail.attach(null)
      world.rail.attach(world.list)
      world.scrollTo(12 * TURN_HEIGHT + 300)

      expect(world.list.scrollTop).toBe(80)
    })

    it('ends a scrub the rail hid under', () => {
      const world = railWorld({ prompts: 12 })
      world.rail.handlers.onPointerDown(world.pointer(3, 1))

      world.rail.attach(null)

      expect(world.list).not.toHaveAttribute('data-scrubbing')
    })

    it('keeps its markers lit when React attaches the same list again', () => {
      const world = railWorld({ prompts: 12 })
      world.scrollTo(700)

      world.rail.attach(null)
      world.rail.attach(world.list)
      world.scrollTo(2 * TURN_HEIGHT + 300)

      // A reset would have left the first two markers lit beside the third.
      expect(world.lit()).toEqual([2])
    })
  })

  describe('pressing', () => {
    it('goes to the prompt of the marker pressed, smoothly', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onPointerDown(world.pointer(3, 1))
      world.rail.handlers.onPointerUp(world.pointer(3))

      expect(world.transcript.navigateTo).toHaveBeenCalledExactlyOnceWith('message:u3', true)
    })

    it('still goes to the marker pressed when items update between pointerdown and pointerup', () => {
      // Regression: setItems clears activeIndex, which dropped a press in flight when a prompt
      // re-keyed or loaded between pointerdown and pointerup.
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onPointerDown(world.pointer(3, 1))
      world.rail.setItems([...world.keys])
      world.rail.handlers.onPointerUp(world.pointer(3))

      expect(world.transcript.navigateTo).toHaveBeenCalledExactlyOnceWith('message:u3', true)
    })

    it('ignores a press that is not the primary button', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onPointerDown({ ...world.pointer(3, 2), button: 2 })
      world.rail.handlers.onPointerUp(world.pointer(3))

      expect(world.transcript.navigateTo).not.toHaveBeenCalled()
    })

    it('goes to each prompt a scrub crosses, at once, and nowhere more on release', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onPointerDown(world.pointer(3, 1))
      expect(world.list).toHaveAttribute('data-scrubbing')
      world.rail.handlers.onPointerMove(world.pointer(4, 1))
      world.rail.handlers.onPointerMove(world.pointer(4, 1))
      world.rail.handlers.onPointerMove(world.pointer(5, 1))
      world.rail.handlers.onPointerUp(world.pointer(5))

      // A smooth scroll per marker would still be running when the next one started.
      expect(world.transcript.navigateTo.mock.calls).toEqual([
        ['message:u4', false],
        ['message:u5', false],
      ])
      expect(world.list).not.toHaveAttribute('data-scrubbing')
    })

    it('keeps scrubbing to the last marker when the drag leaves the end of the rail', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onPointerDown(world.pointer(10, 1))
      world.rail.handlers.onPointerMove({ ...world.pointer(11, 1), clientY: 5_000 })

      expect(world.transcript.navigateTo).toHaveBeenLastCalledWith('message:u11', false)
    })

    it('ends a scrub whose release never reached the rail', () => {
      const world = railWorld({ prompts: 12 })
      world.rail.handlers.onPointerDown(world.pointer(3, 1))

      // The next move arrives with no button down.
      world.rail.handlers.onPointerMove(world.pointer(6))

      expect(world.list).not.toHaveAttribute('data-scrubbing')
      expect(world.transcript.navigateTo).not.toHaveBeenCalled()
    })

    it('does not take focus from the composer', () => {
      const world = railWorld({ prompts: 12 })
      const preventDefault = vi.fn()

      world.rail.handlers.onMouseDown({ preventDefault })

      expect(preventDefault).toHaveBeenCalled()
    })
  })

  describe('keyboard', () => {
    function press(world: ReturnType<typeof railWorld>, key: string, from: number) {
      const preventDefault = vi.fn()
      world.rail.handlers.onKeyDown({ key, target: world.marker(from), preventDefault })
      return preventDefault
    }

    it.each([
      ['ArrowDown', 3, 4],
      ['ArrowUp', 3, 2],
      ['Home', 3, 0],
      ['End', 3, 11],
      ['ArrowUp', 0, 0],
      ['ArrowDown', 11, 11],
    ])('moves focus with %s from marker %i to marker %i', (key, from, to) => {
      const world = railWorld({ prompts: 12 })

      const preventDefault = press(world, key, from)

      expect(world.marker(to)).toHaveFocus()
      // Or the key would also scroll the rail.
      expect(preventDefault).toHaveBeenCalled()
    })

    it('leaves every other key alone', () => {
      const world = railWorld({ prompts: 12 })

      expect(press(world, 'a', 3)).not.toHaveBeenCalled()
    })

    it('shows the preview of the focused marker until focus leaves the rail', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onFocus({ target: world.marker(3) })
      expect(world.active()).toEqual([3])

      world.rail.handlers.onBlur({ relatedTarget: world.marker(4) })
      expect(world.active()).toEqual([3])
      world.rail.handlers.onBlur({ relatedTarget: null })
      expect(world.active()).toEqual([])
    })

    it('goes to the prompt on Enter or Space, which arrive as a click with no pointer', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onClick({ detail: 0, target: world.marker(7) })

      expect(world.transcript.navigateTo).toHaveBeenCalledExactlyOnceWith('message:u7', true)
    })

    it('leaves a pointer click to the press that already handled it', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onClick({ detail: 1, target: world.marker(7) })

      expect(world.transcript.navigateTo).not.toHaveBeenCalled()
    })
  })

  describe('wheel', () => {
    it('scrolls the transcript from a rail that has nothing to scroll itself', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onWheel({ deltaY: 120, deltaMode: 0 })

      // The transcript hears the reader's intent first, as from a wheel over itself.
      expect(world.transcript.wheel).toHaveBeenCalledWith(120)
      expect(world.scroller.scrollTop).toBe(120)
    })

    it.each([
      ['lines', 1, 120],
      ['pages', 2, 1500],
    ])('scrolls by pixels when the wheel reports %s', (_unit, deltaMode, pixels) => {
      const world = railWorld({ prompts: 12 })

      // Three lines or three pages of the 500px viewport, not 3px.
      world.rail.handlers.onWheel({ deltaY: 3, deltaMode })

      expect(world.transcript.wheel).toHaveBeenCalledWith(pixels)
      expect(world.scroller.scrollTop).toBe(pixels)
    })

    it('keeps the wheel when the rail is longer than its height', () => {
      const world = railWorld({ prompts: 20, listHeight: 50 })

      world.rail.handlers.onWheel({ deltaY: 120, deltaMode: 0 })

      expect(world.transcript.wheel).not.toHaveBeenCalled()
      expect(world.scroller.scrollTop).toBe(0)
    })
  })

  describe('arrival', () => {
    it('lights the bubble of the prompt it went to', () => {
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onClick({ detail: 0, target: world.marker(7) })

      expect(world.bubbles[7]?.animate).toHaveBeenCalledOnce()
      expect(world.bubbles[6]?.animate).not.toHaveBeenCalled()
    })

    it('lights a prompt the Host still held once its row is mounted', () => {
      const world = railWorld({ prompts: 12, unmounted: 12 })
      world.rail.handlers.onClick({ detail: 0, target: world.marker(2) })
      const row = document.createElement('div')
      row.setAttribute('data-transcript-row-key', 'message:u2')
      const bubble = document.createElement('div')
      bubble.setAttribute('data-user-message-bubble', '')
      bubble.animate = vi.fn()
      row.append(bubble)

      world.content.append(row)
      world.rail.refresh()
      world.rail.refresh()

      expect(bubble.animate).toHaveBeenCalledOnce()
    })

    it('lights an earlier prompt whose mounted row resolves to an optimistic key', () => {
      const world = railWorld({ prompts: 12, unmounted: 12 })
      world.rail.handlers.onClick({ detail: 0, target: world.marker(2) })
      world.transcript.resolveKey.mockImplementation((key) =>
        key === 'message:u2' ? 'message:optimistic-user-2' : key,
      )
      const row = document.createElement('div')
      row.setAttribute('data-transcript-row-key', 'message:optimistic-user-2')
      const bubble = document.createElement('div')
      bubble.setAttribute('data-user-message-bubble', '')
      bubble.animate = vi.fn()
      row.append(bubble)

      world.content.append(row)
      world.rail.refresh()

      expect(bubble.animate).toHaveBeenCalledOnce()
    })

    it.each([
      [
        'the app is set to reduced motion',
        () => document.documentElement.setAttribute('data-motion', 'reduced'),
      ],
      ['the system prefers reduced motion', () => stubMotionPreference(true)],
    ])('jumps without animating when %s', (_name, reduce) => {
      reduce()
      const world = railWorld({ prompts: 12 })

      world.rail.handlers.onClick({ detail: 0, target: world.marker(7) })

      expect(world.transcript.navigateTo).toHaveBeenCalledExactlyOnceWith('message:u7', false)
      expect(world.bubbles[7]?.animate).not.toHaveBeenCalled()
    })
  })
})
