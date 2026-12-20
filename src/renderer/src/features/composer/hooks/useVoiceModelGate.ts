import type { VoiceModelStatus } from '@shared/types/voice'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('voice-model')

const UNKNOWN_STATUS: VoiceModelStatus = { state: 'idle' }

export interface VoiceModelGate {
  /** The voice model's status, as main broadcasts it. */
  readonly status: VoiceModelStatus
  /** A start is waiting for the model. */
  readonly waiting: boolean
  /**
   * Runs `start` now when the model is ready, otherwise once it is, starting its download when
   * none is under way. A failed download is reported to `onFailed` instead; `retry` starts it again.
   */
  readonly request: (start: () => void) => void
  /** Starts the failed download again and runs `start` once the model is ready. */
  readonly retry: (start: () => void) => void
  /** Drops the waiting start; the download goes on in the background. */
  readonly cancel: () => void
}

interface UseVoiceModelGateOptions {
  readonly onFailed: (message: string) => void
}

/**
 * Holds voice input back until the voice model is downloaded (#464). Main downloads it in the
 * background after the first launch; a press before it finished waits here, showing the download.
 */
export function useVoiceModelGate({ onFailed }: UseVoiceModelGateOptions) {
  const [status, setStatus] = useState<VoiceModelStatus>(UNKNOWN_STATUS)
  const [waiting, setWaiting] = useState(false)
  const pendingStartRef = useRef<(() => void) | null>(null)
  // Counts broadcasts, so an answer to an earlier request never undoes a newer broadcast.
  const broadcastCountRef = useRef(0)

  function apply(next: VoiceModelStatus) {
    setStatus(next)
    const start = pendingStartRef.current
    if (!start) return
    if (next.state === 'ready') {
      pendingStartRef.current = null
      setWaiting(false)
      start()
      return
    }
    if (next.state === 'failed') {
      pendingStartRef.current = null
      setWaiting(false)
      onFailed(next.message)
    }
  }

  const applyBroadcast = useEffectEvent((next: VoiceModelStatus) => {
    broadcastCountRef.current += 1
    apply(next)
  })
  const applyAnswer = useEffectEvent((next: VoiceModelStatus, broadcastsBefore: number) => {
    if (broadcastCountRef.current === broadcastsBefore) apply(next)
  })

  useEffect(() => {
    const unsubscribe = api.onVoiceModelStatus(applyBroadcast)
    const broadcastsBefore = broadcastCountRef.current
    api
      .getVoiceModelStatus()
      .then((current) => applyAnswer(current, broadcastsBefore))
      .catch((error: unknown) => {
        logger.warn('Failed to read the voice model status', { error: String(error) })
      })
    return unsubscribe
  }, [])

  function prepare(start: () => void) {
    pendingStartRef.current = start
    setWaiting(true)
    const broadcastsBefore = broadcastCountRef.current
    api.prepareVoiceModel().then(
      (next) => {
        if (broadcastCountRef.current === broadcastsBefore) apply(next)
      },
      (error: unknown) => {
        pendingStartRef.current = null
        setWaiting(false)
        onFailed(error instanceof Error ? error.message : String(error))
      },
    )
  }

  const gate: VoiceModelGate = {
    status,
    waiting,
    request: (start) => {
      if (status.state === 'ready') {
        start()
        return
      }
      if (status.state === 'failed') {
        onFailed(status.message)
        return
      }
      prepare(start)
    },
    retry: prepare,
    cancel: () => {
      pendingStartRef.current = null
      setWaiting(false)
    },
  }
  return gate
}
