import type { SessionId } from '@shared/types/brand'
import type { JsonValue } from '@shared/types/json'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  createFrameControls,
  DEFAULT_VISUALIZATION_HEIGHT,
  EMPTY_FRAME_ERROR_LOG,
  type InlineVisualizationFrameErrorLog,
} from './inline-visualization-frame-controls'
import {
  subscribeInlineVisualizationFrame,
  subscribeInlineVisualizationTheme,
} from './inline-visualization-frame-bus'
import { handleInlineVisualizationFrameMessage } from './inline-visualization-frame-message'
import { hostVisualizationTheme } from './inline-visualization-host'

function customProtocolOrigin(frameUrl: string) {
  const url = new URL(frameUrl)
  return `${url.protocol}//${url.host}`
}

export function useInlineVisualizationFrame(input: {
  readonly interactionSessionId: SessionId | null
  readonly frameUrl: string | null
  readonly registrationId: string | null
  /** Names this frame in what it reports to the diagnostics contract. */
  readonly instanceId: string
  readonly onDismiss: () => void
  readonly onUnavailable: (reason: string) => void
  readonly onStateChange: (state: JsonValue | null) => void
}) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(DEFAULT_VISUALIZATION_HEIGHT)
  const [errorReason, setErrorReason] = useState<string | null>(null)
  const [errorLog, setErrorLog] = useState<InlineVisualizationFrameErrorLog>(EMPTY_FRAME_ERROR_LOG)
  const capabilityRef = useRef<string | null>(null)
  const brokerPendingRef = useRef(false)
  const { registrationId, instanceId, onDismiss, onUnavailable, onStateChange } = input
  // Created once, holding the latest callbacks itself: a ref passed to a function during render
  // reads to the compiler as ref access and left this hook uncompiled.
  const [controls] = useState(() =>
    createFrameControls({ registrationId, onDismiss, onUnavailable, onStateChange }, instanceId, {
      setErrorReason,
      setErrorLog,
      setHeight,
    }),
  )
  // Declared before the frame's effect, so the callbacks it reads are this render's.
  useLayoutEffect(() => {
    controls.adoptCallbacks({ registrationId, onDismiss, onUnavailable, onStateChange })
  })

  const postToFrame = useCallback(
    (message: object) => {
      if (!input.frameUrl) return
      frameRef.current?.contentWindow?.postMessage(message, customProtocolOrigin(input.frameUrl))
    },
    [input.frameUrl],
  )

  const sendTheme = useCallback(() => {
    postToFrame({
      type: 'openwaggle:inline-visualization:theme',
      theme: hostVisualizationTheme(),
    })
  }, [postToFrame])

  useLayoutEffect(() => {
    const frame = frameRef.current
    if (!frame || !input.frameUrl || !input.registrationId) return
    capabilityRef.current = null
    brokerPendingRef.current = false
    // The load deadline is armed before the frame navigates, so a document that never starts ends.
    controls.begin()
    frame.src = input.frameUrl

    const frameWindow = frame.contentWindow
    if (!frameWindow) {
      controls.unreachable()
      return controls.stop
    }
    const origin = customProtocolOrigin(input.frameUrl)
    const ping = () => {
      postToFrame({ type: 'openwaggle:inline-visualization:health-check' })
    }
    const unsubscribeFrame = subscribeInlineVisualizationFrame(frameWindow, origin, (event) => {
      handleInlineVisualizationFrameMessage(event.data, {
        interactionSessionId: input.interactionSessionId,
        capability: capabilityRef,
        brokerPending: brokerPendingRef,
        onBootstrap: () => {
          controls.bootstrapped(ping)
        },
        onReady: () => {
          controls.readyReceived(ping)
        },
        onAlive: controls.alive,
        endFrame: controls.endFrame,
        flushStateChange: controls.flushStateChange,
        sendTheme,
        postToFrame,
        onSourceUnavailable: controls.sourceUnavailable,
        onFrameError: controls.errorReported,
        onErrorRepeats: controls.errorRepeated,
        setHeight: controls.reportHeight,
        onDismiss: controls.onDismiss,
        scheduleStateChange: controls.scheduleStateChange,
      })
    })
    const unsubscribeTheme = subscribeInlineVisualizationTheme(sendTheme)
    return () => {
      unsubscribeFrame()
      unsubscribeTheme()
      controls.flushStateChange()
      controls.dispose()
      capabilityRef.current = null
      brokerPendingRef.current = false
    }
  }, [
    controls,
    input.frameUrl,
    input.registrationId,
    input.interactionSessionId,
    postToFrame,
    sendTheme,
  ])

  const handleLoad = () => {
    controls.frameLoaded(capabilityRef.current !== null)
  }

  const reset = () => {
    controls.clearPendingState()
    controls.resetHeight()
    setErrorReason(null)
    setErrorLog(EMPTY_FRAME_ERROR_LOG)
    capabilityRef.current = null
  }

  return { frameRef, height, errorReason, errorLog, handleLoad, reset }
}
