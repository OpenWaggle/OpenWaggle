import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import {
  CLONE_OPENING_SESSION_MESSAGE,
  type CloneAndWorkOnResult,
  type InspectCloneDestinationResult,
  type RepositoryCloneProgress,
} from '@shared/types/repository-clone'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import {
  clientDestinationIssue,
  defaultCloneParentDirectory,
  joinDestinationPreview,
} from '../model/clone-destination'

const INSPECT_DEBOUNCE_MS = 200

export type StartedCloneSession = Extract<CloneAndWorkOnResult, { readonly status: 'started' }>

interface UseCloneAndWorkOnOptions {
  readonly page: ChangeRequestPageDetail
  readonly onStarted: (result: StartedCloneSession) => void
  readonly onWorkOnRefused: (message: string) => void
  readonly onClose: () => void
}

interface CompletedInspection {
  readonly key: string
  readonly result: InspectCloneDestinationResult
}

const INSPECT_STATUSES = new Set(['ready', 'existing-clone', 'occupied', 'invalid'])
const CLONE_AND_WORK_ON_STATUSES = new Set(['started', 'clone-failed', 'work-on-refused'])

function hasAllowedStatus(value: unknown, allowed: ReadonlySet<string>) {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    typeof value.status === 'string' &&
    allowed.has(value.status)
  )
}

function isInspectResult(value: unknown): value is InspectCloneDestinationResult {
  return hasAllowedStatus(value, INSPECT_STATUSES)
}

function isCloneAndWorkOnResult(value: unknown): value is CloneAndWorkOnResult {
  return hasAllowedStatus(value, CLONE_AND_WORK_ON_STATUSES)
}

function isSubmittableInspection(inspection: InspectCloneDestinationResult | null) {
  return inspection?.status === 'ready' || inspection?.status === 'existing-clone'
}

function subscribeCloneProgress(
  operationId: string,
  mountedRef: { readonly current: boolean },
  onProgress: (progress: RepositoryCloneProgress) => void,
) {
  if (!('onSessionHostEvent' in api)) return () => undefined
  return api.onSessionHostEvent((envelope) => {
    if (!mountedRef.current) return
    if (envelope.payload.kind !== 'repository-clone-progress') return
    if (envelope.payload.progress.operationId !== operationId) return
    onProgress(envelope.payload.progress)
  })
}

function applyCloneOutcome(
  raw: unknown,
  handlers: {
    readonly isMounted: () => boolean
    readonly refreshAfterProjectAdded: () => void
    readonly onClose: () => void
    readonly onStarted: (result: StartedCloneSession) => void
    readonly onWorkOnRefused: (message: string) => void
    readonly setError: (message: string) => void
    readonly setCancelledNotice: (message: string) => void
    readonly bumpInspect: () => void
  },
) {
  if (!isCloneAndWorkOnResult(raw)) {
    if (handlers.isMounted()) {
      handlers.setError('OpenWaggle received an unexpected answer while cloning.')
    }
    return
  }
  if (raw.status === 'started') {
    handlers.refreshAfterProjectAdded()
    if (!handlers.isMounted()) return
    handlers.onClose()
    handlers.onStarted(raw)
    return
  }
  if (raw.status === 'work-on-refused') {
    handlers.refreshAfterProjectAdded()
    if (!handlers.isMounted()) return
    handlers.onClose()
    handlers.onWorkOnRefused(raw.message)
    return
  }
  if (!handlers.isMounted()) return
  if (raw.code === 'cancelled') handlers.setCancelledNotice(raw.message)
  else handlers.setError(raw.message)
  handlers.bumpInspect()
}

/**
 * Owns destination editing, debounced Host inspection, live clone progress, cancellation, and
 * completion for `CloneAndWorkOnDialog`.
 */
export function useCloneAndWorkOn({
  page,
  onStarted,
  onWorkOnRefused,
  onClose,
}: UseCloneAndWorkOnOptions) {
  const settings = usePreferencesStore((state) => state.settings)
  const queryClient = useQueryClient()
  const { repository, url } = page.detail

  const [parentDirectory, setParentDirectory] = useState(() =>
    defaultCloneParentDirectory(settings),
  )
  const [folderName, setFolderName] = useState(() => repository.repository)
  const [completedInspection, setCompletedInspection] = useState<CompletedInspection | null>(null)
  const [inspectVersion, setInspectVersion] = useState(0)
  const [running, setRunning] = useState(false)
  const [cancellable, setCancellable] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [progress, setProgress] = useState<RepositoryCloneProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cancelledNotice, setCancelledNotice] = useState<string | null>(null)

  const inspectCounterRef = useRef(0)
  const activeOperationRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const unsubscribeRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      unsubscribeRef.current?.()
      unsubscribeRef.current = null
    }
  }, [])

  const clientIssue = clientDestinationIssue(parentDirectory, folderName)
  const inspectKey = `${parentDirectory}\u0000${folderName}\u0000${String(inspectVersion)}`

  useEffect(() => {
    if (running || clientIssue !== null) return
    const requestId = ++inspectCounterRef.current
    const timer = window.setTimeout(() => {
      void api
        .repositoryClone({ action: 'inspect', parentDirectory, folderName, repository })
        .then((result) => {
          if (!mountedRef.current || inspectCounterRef.current !== requestId) return
          setCompletedInspection({
            key: inspectKey,
            result: isInspectResult(result)
              ? result
              : {
                  status: 'invalid',
                  fullPath: null,
                  reason: 'OpenWaggle received an unexpected answer while checking this folder.',
                },
          })
        })
        .catch((cause: unknown) => {
          if (!mountedRef.current || inspectCounterRef.current !== requestId) return
          setCompletedInspection({
            key: inspectKey,
            result: {
              status: 'invalid',
              fullPath: null,
              reason: ipcFailureMessage(cause, 'Could not inspect this destination folder.'),
            },
          })
        })
    }, INSPECT_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [clientIssue, folderName, inspectKey, parentDirectory, repository, running])

  const inspection: InspectCloneDestinationResult | null =
    clientIssue !== null
      ? { status: 'invalid', fullPath: null, reason: clientIssue }
      : completedInspection?.key === inspectKey
        ? completedInspection.result
        : null
  const inspecting = !running && clientIssue === null && completedInspection?.key !== inspectKey

  const updateParentDirectory = (value: string) => {
    setParentDirectory(value)
    setError(null)
    setCancelledNotice(null)
  }

  const updateFolderName = (value: string) => {
    setFolderName(value)
    setError(null)
    setCancelledNotice(null)
  }

  const chooseParentDirectory = async () => {
    if (running) return
    try {
      const selected = await api.selectProjectFolder()
      if (mountedRef.current && selected !== null) updateParentDirectory(selected)
    } catch (cause) {
      if (mountedRef.current) {
        setError(ipcFailureMessage(cause, 'Could not open the folder picker.'))
      }
    }
  }

  const refreshAfterProjectAdded = () => {
    void usePreferencesStore
      .getState()
      .loadSettings()
      .catch(() => undefined)
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.lists })
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.linkedSessionsRoot })
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.requestReads(url) })
  }

  const canSubmit =
    !running && !inspecting && clientIssue === null && isSubmittableInspection(inspection)

  const start = async () => {
    if (!canSubmit || !isSubmittableInspection(inspection)) return
    const adoptingExisting = inspection?.status === 'existing-clone'
    const operationId = globalThis.crypto.randomUUID()
    activeOperationRef.current = operationId
    setRunning(true)
    setCancellable(!adoptingExisting)
    setCancelling(false)
    setError(null)
    setCancelledNotice(null)
    setProgress({
      operationId,
      phase: 'starting',
      percent: null,
      message: adoptingExisting ? 'Adding project…' : 'Starting clone…',
    })
    const unsubscribe = subscribeCloneProgress(operationId, mountedRef, (next) => {
      setProgress(next)
      if (next.message === CLONE_OPENING_SESSION_MESSAGE) setCancellable(false)
    })
    unsubscribeRef.current?.()
    unsubscribeRef.current = unsubscribe
    try {
      const raw = await api.repositoryClone({
        action: 'clone-and-work-on',
        operationId,
        url,
        parentDirectory,
        folderName,
        repository,
      })
      applyCloneOutcome(raw, {
        isMounted: () => mountedRef.current,
        refreshAfterProjectAdded,
        onClose,
        onStarted,
        onWorkOnRefused,
        setError,
        setCancelledNotice,
        bumpInspect: () => setInspectVersion((value) => value + 1),
      })
    } catch (cause) {
      if (mountedRef.current) {
        setError(ipcFailureMessage(cause, 'Could not clone this repository. Try again.'))
        setInspectVersion((value) => value + 1)
      }
    } finally {
      if (unsubscribeRef.current === unsubscribe) unsubscribeRef.current = null
      unsubscribe()
      activeOperationRef.current = null
      if (mountedRef.current) {
        setRunning(false)
        setCancellable(false)
        setCancelling(false)
        setProgress(null)
      }
    }
  }

  const cancel = () => {
    const operationId = activeOperationRef.current
    if (!running || !cancellable || cancelling || operationId === null) return
    setCancelling(true)
    void api.repositoryClone({ action: 'cancel', operationId }).catch(() => undefined)
  }

  const fullPathPreview =
    inspection?.fullPath ?? joinDestinationPreview(parentDirectory, folderName)

  return {
    parentDirectory,
    folderName,
    fullPathPreview,
    inspection,
    inspecting,
    running,
    canCancel: running && cancellable && !cancelling,
    cancelling,
    progress,
    error,
    cancelledNotice,
    canSubmit,
    updateParentDirectory,
    updateFolderName,
    chooseParentDirectory,
    start,
    cancel,
  }
}
