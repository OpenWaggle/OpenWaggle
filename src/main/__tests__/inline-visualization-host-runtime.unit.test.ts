import { describe, expect, it, vi } from 'vitest'
import {
  LUCIDE_RUNTIME_URL,
  runtimeHarness,
} from './inline-visualization-host-runtime.test-harness'

describe('inline visualization host runtime', () => {
  it('loads Lucide asynchronously from the URL the document passes it', () => {
    const { appendedScripts } = runtimeHarness()

    expect(appendedScripts).toEqual([
      expect.objectContaining({ async: true, src: LUCIDE_RUNTIME_URL }),
    ])
  })

  it('does not report readiness until fragment parsing reaches DOMContentLoaded', () => {
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()

    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'openwaggle:inline-visualization:bootstrap' }),
    )
    expect(postedMessages).not.toContainEqual(
      expect.objectContaining({ type: 'openwaggle:inline-visualization:ready' }),
    )
    dispatchWindowEvent('DOMContentLoaded')
    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'openwaggle:inline-visualization:ready' }),
    )
  })

  it('answers a trusted heartbeat with a pong while the page is still parsing, never with ready', () => {
    const {
      dispatchHostMessage,
      dispatchSyntheticHostMessage,
      dispatchWindowEvent,
      postedMessages,
    } = runtimeHarness()
    const types = () => postedMessages.map((message) => Reflect.get(message ?? {}, 'type'))

    dispatchSyntheticHostMessage({ type: 'openwaggle:inline-visualization:health-check' })
    expect(types()).not.toContain('openwaggle:inline-visualization:pong')

    dispatchHostMessage({ type: 'openwaggle:inline-visualization:health-check' })

    expect(types()).toContain('openwaggle:inline-visualization:pong')
    expect(types()).not.toContain('openwaggle:inline-visualization:ready')
    dispatchWindowEvent('DOMContentLoaded')
    expect(types()).toContain('openwaggle:inline-visualization:ready')
  })

  it('accepts Escape dismissal only from a trusted keyboard event', () => {
    const { dispatchWindowEvent, postedMessages } = runtimeHarness()
    dispatchWindowEvent('keydown', { key: 'Escape', isTrusted: false })
    expect(postedMessages).not.toContainEqual(
      expect.objectContaining({ type: 'openwaggle:inline-visualization:dismiss' }),
    )
    dispatchWindowEvent('keydown', { key: 'Escape', isTrusted: true })
    expect(postedMessages).toContainEqual(
      expect.objectContaining({ type: 'openwaggle:inline-visualization:dismiss' }),
    )
  })

  it('rejects a follow-up when fragment code shadows browser activation state', async () => {
    const { navigator, postedMessages, runtimeWindow } = runtimeHarness()
    Object.defineProperty(navigator, 'userActivation', {
      configurable: true,
      value: { isActive: true },
    })
    Object.defineProperty(runtimeWindow, 'event', {
      configurable: true,
      value: { isTrusted: true, type: 'click' },
    })

    const openai = runtimeWindow.openai
    if (!openai) throw new Error('Expected the trusted runtime API.')
    await expect(openai.sendFollowUpMessage('Untrusted automatic follow-up')).resolves.toBe(false)
    expect(postedMessages).not.toContainEqual(
      expect.objectContaining({ type: 'openwaggle:inline-visualization:follow-up' }),
    )
  })

  it('allows a current trusted click even when native user activation is unavailable', async () => {
    const { dispatchHostMessage, dispatchTrustedDocumentEvent, postedMessages, runtimeWindow } =
      runtimeHarness(false)
    const openai = runtimeWindow.openai
    if (!openai) throw new Error('Expected the trusted runtime API.')

    let result: Promise<boolean> | undefined
    dispatchTrustedDocumentEvent('click', () => {
      result = openai.sendFollowUpMessage('Trusted interactive follow-up')
    })
    if (!result) throw new Error('Expected a follow-up result promise.')
    const request = postedMessages.find(
      (message): message is { capability: string; requestId: string; type: string } =>
        typeof message === 'object' &&
        message !== null &&
        'type' in message &&
        message.type === 'openwaggle:inline-visualization:follow-up',
    )
    expect(request).toBeDefined()
    dispatchHostMessage({
      type: 'openwaggle:inline-visualization:follow-up-result',
      requestId: request?.requestId,
      accepted: true,
    })

    await expect(result).resolves.toBe(true)
  })

  it('keeps trusted frame input active through Chromium listener microtask checkpoints', async () => {
    const {
      dispatchHostMessage,
      dispatchTrustedDocumentEventAfterMicrotask,
      postedMessages,
      runtimeWindow,
    } = runtimeHarness(true)
    const openai = runtimeWindow.openai
    if (!openai) throw new Error('Expected the trusted runtime API.')

    let result: Promise<boolean> | undefined
    await dispatchTrustedDocumentEventAfterMicrotask('click', () => {
      result = openai.sendFollowUpMessage('Trusted sandbox follow-up')
    })
    if (!result) throw new Error('Expected a follow-up result promise.')
    const request = postedMessages.find(
      (message): message is { capability: string; requestId: string; type: string } =>
        typeof message === 'object' &&
        message !== null &&
        'type' in message &&
        message.type === 'openwaggle:inline-visualization:follow-up',
    )
    expect(request).toBeDefined()
    dispatchHostMessage({
      type: 'openwaggle:inline-visualization:follow-up-result',
      requestId: request?.requestId,
      accepted: true,
    })

    await expect(result).resolves.toBe(true)
  })

  it('rejects inherited native activation without a trusted event inside the frame', async () => {
    const { postedMessages, runtimeWindow } = runtimeHarness(true)
    const openai = runtimeWindow.openai
    if (!openai) throw new Error('Expected the trusted runtime API.')

    await expect(openai.sendFollowUpMessage('Inherited activation attack')).resolves.toBe(false)
    expect(postedMessages).not.toContainEqual(
      expect.objectContaining({ type: 'openwaggle:inline-visualization:follow-up' }),
    )
  })

  it('rejects synthetic and delayed calls outside trusted frame-event dispatch', async () => {
    const { dispatchSyntheticDocumentEvent, dispatchTrustedDocumentEvent, runtimeWindow } =
      runtimeHarness(true)
    const openai = runtimeWindow.openai
    if (!openai) throw new Error('Expected the trusted runtime API.')

    let syntheticResult: Promise<boolean> | undefined
    dispatchSyntheticDocumentEvent('click', () => {
      syntheticResult = openai.sendFollowUpMessage('Synthetic event attack')
    })
    if (!syntheticResult) throw new Error('Expected a synthetic-event result promise.')
    await expect(syntheticResult).resolves.toBe(false)

    dispatchTrustedDocumentEvent('click', () => undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await expect(openai.sendFollowUpMessage('Delayed event attack')).resolves.toBe(false)
  })

  it.each(['keydown', 'pointerdown', 'pointerup'])(
    'does not authorize a follow-up from an unrelated trusted %s event',
    async (eventType) => {
      const { dispatchTrustedDocumentEvent, runtimeWindow } = runtimeHarness()
      const openai = runtimeWindow.openai
      if (!openai) throw new Error('Expected the trusted runtime API.')

      let result: Promise<boolean> | undefined
      dispatchTrustedDocumentEvent(eventType, () => {
        result = openai.sendFollowUpMessage('Unrelated input attack')
      })
      if (!result) throw new Error('Expected a follow-up result promise.')
      await expect(result).resolves.toBe(false)
    },
  )

  it('rejects synthetic host messages even when they claim to come from the parent', async () => {
    const {
      dispatchHostMessage,
      dispatchSyntheticHostMessage,
      dispatchTrustedDocumentEvent,
      postedMessages,
      runtimeWindow,
    } = runtimeHarness()
    const openai = runtimeWindow.openai
    if (!openai) throw new Error('Expected the trusted runtime API.')

    let result: Promise<boolean> | undefined
    dispatchTrustedDocumentEvent('click', () => {
      result = openai.sendFollowUpMessage('Authenticated host result probe')
    })
    if (!result) throw new Error('Expected a follow-up result promise.')
    const request = postedMessages.find(
      (message): message is { requestId: string; type: string } =>
        typeof message === 'object' &&
        message !== null &&
        'type' in message &&
        message.type === 'openwaggle:inline-visualization:follow-up',
    )
    expect(request).toBeDefined()
    const resultMessage = {
      type: 'openwaggle:inline-visualization:follow-up-result',
      requestId: request?.requestId,
    }
    dispatchSyntheticHostMessage({ ...resultMessage, accepted: true })
    dispatchHostMessage({ ...resultMessage, accepted: false })

    await expect(result).resolves.toBe(false)
  })

  it('applies host theme variables and the explicit reduced-motion preference', () => {
    const { dispatchHostMessage, documentElement, rootStyleValues, runtimeWindow } = runtimeHarness(
      false,
      true,
    )

    const reducedMotionQuery = runtimeWindow.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!reducedMotionQuery) throw new Error('Expected the reduced-motion media query bridge.')
    const functionListener = vi.fn()
    const objectListener = { handleEvent: vi.fn() }
    const onChange = vi.fn()
    reducedMotionQuery.addEventListener('change', functionListener)
    reducedMotionQuery.addEventListener('change', objectListener)
    reducedMotionQuery.onchange = onChange

    expect(reducedMotionQuery.matches).toBe(true)

    dispatchHostMessage({
      type: 'openwaggle:inline-visualization:theme',
      theme: {
        colorScheme: 'light',
        reducedMotion: true,
        variables: { '--font-size-base': '18px' },
      },
    })

    expect(documentElement.style.colorScheme).toBe('light')
    expect(documentElement.dataset).toMatchObject({ motion: 'reduced', theme: 'light' })
    expect(rootStyleValues.get('--font-size-base')).toBe('18px')

    dispatchHostMessage({
      type: 'openwaggle:inline-visualization:theme',
      theme: { colorScheme: 'dark', reducedMotion: false, variables: {} },
    })

    expect(documentElement.dataset).not.toHaveProperty('motion')
    expect(reducedMotionQuery.matches).toBe(false)
    for (const listener of [functionListener, objectListener.handleEvent, onChange]) {
      expect(listener).toHaveBeenCalledOnce()
      expect(listener).toHaveBeenCalledWith(expect.objectContaining({ matches: false }))
    }
  })

  it('honors once and abort options for reduced-motion change listeners', () => {
    const { dispatchHostMessage, runtimeWindow } = runtimeHarness()
    const reducedMotionQuery = runtimeWindow.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!reducedMotionQuery) throw new Error('Expected the reduced-motion media query bridge.')
    const onceListener = vi.fn()
    const abortableListener = vi.fn()
    const abortController = new AbortController()
    reducedMotionQuery.addEventListener('change', onceListener, { once: true })
    reducedMotionQuery.addEventListener('change', abortableListener, {
      signal: abortController.signal,
    })
    abortController.abort()

    dispatchHostMessage({
      type: 'openwaggle:inline-visualization:theme',
      theme: { colorScheme: 'dark', reducedMotion: true, variables: {} },
    })
    dispatchHostMessage({
      type: 'openwaggle:inline-visualization:theme',
      theme: { colorScheme: 'dark', reducedMotion: false, variables: {} },
    })

    expect(onceListener).toHaveBeenCalledOnce()
    expect(onceListener).toHaveBeenCalledWith(expect.objectContaining({ matches: true }))
    expect(abortableListener).not.toHaveBeenCalled()
  })
})
