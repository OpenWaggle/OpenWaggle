import { act } from '@testing-library/react'

/**
 * Waits for jsdom's next animation frame inside `act`, so what the frame and the observers before it
 * set in React state has rendered when it resolves. Outside `act`, a state a MutationObserver set
 * rendered in a later task, and on a loaded machine the frame, which jsdom runs on a 60 Hz timer,
 * could come first.
 */
export function nextFrame() {
  return act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  })
}
