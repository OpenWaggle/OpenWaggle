import type {
  InspectCloneDestinationResult,
  RepositoryCloneProgress,
} from '@shared/types/repository-clone'
import { api } from '@/shared/lib/ipc'
import type { CloneWorkOnOutcome, StartedCloneSession } from './clone-work-on-types'

/* The answers and events the "Clone and work on this" dialog's hook reads, told apart and applied. */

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

export function isInspectResult(value: unknown): value is InspectCloneDestinationResult {
  return hasAllowedStatus(value, INSPECT_STATUSES)
}

function isCloneWorkOnOutcome(value: unknown): value is CloneWorkOnOutcome {
  return hasAllowedStatus(value, CLONE_AND_WORK_ON_STATUSES)
}

export function isSubmittableInspection(inspection: InspectCloneDestinationResult | null) {
  return inspection?.status === 'ready' || inspection?.status === 'existing-clone'
}

export function subscribeCloneProgress(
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

export function applyCloneOutcome(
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
  if (!isCloneWorkOnOutcome(raw)) {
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
