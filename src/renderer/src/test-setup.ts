import { cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'
import { stopFeedingDiffMemory } from '@/features/diff-panel/hooks/diff-memory-feed'
import { forgetLoadedDiffs } from '@/features/diff-panel/hooks/diff-panel-diffs-state'

const TEST_OBJECT_URL_PREFIX = 'blob:openwaggle-test-object-url-'
const INITIAL_TEST_OBJECT_URL_SEQUENCE = 0
const TEST_OBJECT_URL_SEQUENCE_INCREMENT = 1
let testObjectUrlSequence = INITIAL_TEST_OBJECT_URL_SEQUENCE

// Polyfill ResizeObserver for jsdom (required by Lexical AutoResizePlugin)
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

if (typeof globalThis.HTMLCanvasElement !== 'undefined') {
  globalThis.HTMLCanvasElement.prototype.getContext = function getContext() {
    return null
  }
}

if (typeof URL.createObjectURL === 'undefined') {
  URL.createObjectURL = function createObjectURL() {
    testObjectUrlSequence += TEST_OBJECT_URL_SEQUENCE_INCREMENT
    return `${TEST_OBJECT_URL_PREFIX}${testObjectUrlSequence}`
  }
}

// jsdom lays nothing out, so it has no scrolling to do.
if (typeof Element.prototype.scrollIntoView === 'undefined') {
  Element.prototype.scrollIntoView = function scrollIntoView() {}
}

if (typeof URL.revokeObjectURL === 'undefined') {
  URL.revokeObjectURL = function revokeObjectURL() {}
}

afterEach(async () => {
  cleanup()
  // The diff panel remembers each scope's last diff for the renderer's life, and its feed keeps
  // the preload listener of the test that started it; workers are reused, so every test and file
  // starts with an empty memory and no feed.
  forgetLoadedDiffs()
  stopFeedingDiffMemory()
  // Unmounting notifies TanStack Query observers on a timer of its own; let it run while the
  // DOM is still here, so it never fires once the test environment is torn down.
  if (!vi.isFakeTimers()) await new Promise((resolve) => setTimeout(resolve, 0))
})
