import { MAX_INLINE_VISUALIZATION_STATE_NODES } from '@shared/constants/inline-visualization'
import { describe, expect, it, vi } from 'vitest'
import { withPatchedProperties } from './inline-visualization-frame-patches.test-harness'
import { runtimeHarness } from './inline-visualization-host-runtime.test-harness'

function openAi(runtimeWindow: ReturnType<typeof runtimeHarness>['runtimeWindow']) {
  const openai = runtimeWindow.openai
  if (!openai) throw new Error('Expected the trusted runtime API.')
  return openai
}

describe('inline visualization host runtime state', () => {
  it('coalesces bounded JSON visualization state for the authenticated host', async () => {
    const { postedMessages, runtimeWindow } = runtimeHarness()
    const openai = openAi(runtimeWindow)

    expect(openai.setVisualizationState({ selected: 'service-a' })).toBe(true)
    expect(openai.setVisualizationState({ selected: 'service-b', filters: ['errors'] })).toBe(true)
    expect(
      postedMessages.filter(
        (message) =>
          typeof message === 'object' &&
          message !== null &&
          'type' in message &&
          message.type === 'openwaggle:inline-visualization:state',
      ),
    ).toHaveLength(0)

    await Promise.resolve()

    expect(postedMessages).toContainEqual(
      expect.objectContaining({
        type: 'openwaggle:inline-visualization:state',
        state: { selected: 'service-b', filters: ['errors'] },
      }),
    )
  })

  it('rejects non-JSON and oversized visualization state', () => {
    const { postedMessages, runtimeWindow } = runtimeHarness()
    const openai = openAi(runtimeWindow)
    const cyclic: { self?: unknown } = {}
    cyclic.self = cyclic

    expect(openai.setVisualizationState(cyclic)).toBe(false)
    expect(openai.setVisualizationState({ callback: () => undefined })).toBe(false)
    expect(openai.setVisualizationState({ value: 'x'.repeat(20_000) })).toBe(false)
    expect(postedMessages).not.toContainEqual(
      expect.objectContaining({ type: 'openwaggle:inline-visualization:state' }),
    )
  })

  it('flushes a new selection before a same-interaction follow-up', () => {
    const { dispatchTrustedDocumentEvent, postedMessages, runtimeWindow } = runtimeHarness(true)
    const openai = openAi(runtimeWindow)

    dispatchTrustedDocumentEvent('click', () => {
      openai.setVisualizationState({ selectedService: 'api' })
      void openai.sendFollowUpMessage('Explain the selection')
    })

    expect(
      postedMessages
        .filter(
          (message): message is { type: string } =>
            typeof message === 'object' && message !== null && 'type' in message,
        )
        .map((message) => message.type)
        .filter((type) => type.endsWith(':state') || type.endsWith(':follow-up')),
    ).toEqual([
      'openwaggle:inline-visualization:state',
      'openwaggle:inline-visualization:follow-up',
    ])
  })

  it('coalesces mutation and resize bursts to one measurement per animation frame', () => {
    const {
      dispatchMutations,
      dispatchResize,
      dispatchWindowEvent,
      flushAnimationFrames,
      mutationObserverOptions,
      postedMessages,
      setContentHeight,
    } = runtimeHarness()
    const resizeMessages = () =>
      postedMessages.filter(
        (message) =>
          typeof message === 'object' &&
          message !== null &&
          'type' in message &&
          message.type === 'openwaggle:inline-visualization:resize',
      )

    dispatchWindowEvent('DOMContentLoaded')
    expect(mutationObserverOptions).toContainEqual({
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'open'],
      childList: true,
      subtree: true,
      characterData: true,
    })
    expect(resizeMessages()).toHaveLength(1)
    for (let index = 0; index < 100; index += 1) {
      dispatchMutations()
      dispatchResize()
    }
    expect(resizeMessages()).toHaveLength(1)

    setContentHeight(500)
    flushAnimationFrames()
    expect(resizeMessages()).toHaveLength(2)
  })
})

describe('inline visualization host runtime restored state', () => {
  it('exposes the restored state before fragment scripts run and tracks later reports', () => {
    const { restoredStateMetadata, runtimeWindow } = runtimeHarness(
      false,
      false,
      JSON.stringify({ selected: 'B' }),
    )
    const openai = openAi(runtimeWindow)

    expect(openai.visualizationState).toEqual({ selected: 'B' })
    expect(restoredStateMetadata.remove).toHaveBeenCalledOnce()
    const copy = openai.visualizationState
    if (typeof copy === 'object' && copy !== null) Object.assign(copy, { selected: 'tampered' })
    expect(openai.visualizationState).toEqual({ selected: 'B' })

    expect(openai.setVisualizationState({ selected: 'C' })).toBe(true)
    expect(openai.visualizationState).toEqual({ selected: 'C' })
    expect(openai.setVisualizationState(null)).toBe(true)
    expect(openai.visualizationState).toBeNull()
  })

  it('starts without restored state on a first load or a malformed restore', () => {
    expect(runtimeHarness().runtimeWindow.openai?.visualizationState).toBeNull()
    expect(
      runtimeHarness(false, false, '{not json').runtimeWindow.openai?.visualizationState,
    ).toBeNull()
  })

  it('ignores an oversized restored state but still removes its metadata', () => {
    const { restoredStateMetadata, runtimeWindow } = runtimeHarness(
      false,
      false,
      JSON.stringify({ value: 'x'.repeat(17 * 1024) }),
    )

    expect(runtimeWindow.openai?.visualizationState).toBeNull()
    expect(restoredStateMetadata.remove).toHaveBeenCalledOnce()
  })
})

describe('inline visualization host runtime Lucide placeholder', () => {
  it('defers icon calls made before the async runtime loads instead of crashing the fragment', () => {
    const { dispatchWindowEvent, loadScripts, postedMessages, runtimeWindow } = runtimeHarness()
    const placeholder = runtimeWindow.lucide
    if (!placeholder) throw new Error('Expected the Lucide placeholder.')

    expect(() => placeholder.createIcons({ attrs: { width: 14, height: 14 } })).not.toThrow()

    const createIcons = vi.fn()
    runtimeWindow.lucide = { createIcons }
    loadScripts()
    expect(createIcons).not.toHaveBeenCalled()

    dispatchWindowEvent('DOMContentLoaded')
    expect(createIcons.mock.calls).toEqual([[{ attrs: { width: 14, height: 14 } }], []])
    placeholder.createIcons({ attrs: { width: 16, height: 16 } })
    expect(createIcons).toHaveBeenLastCalledWith({ attrs: { width: 16, height: 16 } })
    expect(postedMessages).not.toContainEqual(
      expect.objectContaining({ type: 'openwaggle:inline-visualization:error' }),
    )
  })

  it('keeps deferred icon requests private from fragments that patch Array.prototype', () => {
    const { dispatchWindowEvent, loadScripts, runtimeWindow } = runtimeHarness()
    const placeholder = runtimeWindow.lucide
    if (!placeholder) throw new Error('Expected the Lucide placeholder.')
    const iconOptions = { attrs: { width: 12 } }
    const createIcons = vi.fn()
    const originalPush = Array.prototype.push
    let observedPushes = 0

    withPatchedProperties(
      [
        [
          Array.prototype,
          'push',
          function observedPush(this: unknown[], ...items: unknown[]) {
            if (items.includes(iconOptions)) observedPushes += 1
            return Reflect.apply(originalPush, this, items)
          },
        ],
        [
          Array.prototype,
          'splice',
          () => {
            throw new Error('tampered')
          },
        ],
      ],
      () => {
        placeholder.createIcons(iconOptions)
        runtimeWindow.lucide = { createIcons }
        loadScripts()
        dispatchWindowEvent('DOMContentLoaded')
      },
    )

    expect(observedPushes).toBe(0)
    expect(createIcons).toHaveBeenCalledWith(iconOptions)
  })
})

describe('inline visualization host runtime state bounds', () => {
  it('refuses a state wider than the host will retain instead of reporting success', () => {
    const openai = openAi(runtimeHarness().runtimeWindow)

    expect(openai.setVisualizationState(Array.from({ length: 2500 }, () => 'x'))).toBe(false)
    expect(openai.setVisualizationState(Array.from({ length: 1999 }, () => 'x'))).toBe(true)
  })

  // Shared references are walked once per path: a diamond chain doubles the visits per level, so
  // only the node budget, which counts every visit, keeps a 20-deep one from taking 2^20 visits.
  it.each([
    { depth: 5, accepted: true },
    { depth: 20, accepted: false },
  ])(
    'walks a $depth-deep diamond of shared references within the node budget',
    ({ depth, accepted }) => {
      const openai = openAi(runtimeHarness().runtimeWindow)
      let visits = 0
      let node: object = {}
      for (let level = 0; level < depth; level += 1) {
        const shared = node
        const read = () => {
          visits += 1
          return shared
        }
        node = Object.defineProperties(
          {},
          {
            left: { enumerable: true, get: read },
            right: { enumerable: true, get: read },
          },
        )
      }

      expect(openai.setVisualizationState(node)).toBe(accepted)
      expect(visits).toBeLessThanOrEqual(MAX_INLINE_VISUALIZATION_STATE_NODES)
    },
  )
})
