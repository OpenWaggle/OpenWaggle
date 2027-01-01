import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  InspectCloneDestinationResult,
  InspectCloneUrlResult,
} from '@shared/types/repository-clone'
import { useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { clientDestinationIssue } from '../model/clone-destination'

const INSPECT_DEBOUNCE_MS = 200
const INSPECT_STATUSES = new Set(['ready', 'existing-clone', 'occupied', 'invalid'])

function isInspectUrlResult(value: unknown): value is InspectCloneUrlResult {
  return (
    typeof value === 'object' && value !== null && 'ok' in value && typeof value.ok === 'boolean'
  )
}

function isInspectDestinationResult(value: unknown): value is InspectCloneDestinationResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    typeof value.status === 'string' &&
    INSPECT_STATUSES.has(value.status)
  )
}

function invalidDestination(reason: string) {
  const result: InspectCloneDestinationResult = { status: 'invalid', fullPath: null, reason }
  return result
}

interface CompletedKeyed<T> {
  readonly key: string
  readonly value: T
}

/** What the URL tab shows of the Host's answer: the URL's own facts, and the folder check if any. */
function withCurrentDestination(
  parsed: InspectCloneUrlResult | null,
  destination: CompletedKeyed<InspectCloneDestinationResult | undefined> | null,
  destinationKey: string,
) {
  if (parsed === null || !parsed.ok) return parsed
  const { destination: _asked, ...facts } = parsed
  const current = destination?.key === destinationKey ? destination.value : undefined
  const inspection: InspectCloneUrlResult =
    current === undefined ? facts : { ...facts, destination: current }
  return inspection
}

/**
 * Inspects a pasted URL after a short pause, then the destination folder once the folder name is
 * known: the person's own, else the repository's name from the URL's first answer. The URL's facts
 * stay while the folder is checked again, so a folder edit never hides the repository.
 */
export function useUrlInspection(input: {
  readonly active: boolean
  readonly urlInput: string
  readonly parentDirectory: string
  readonly folderName: string
}) {
  const { active, urlInput, parentDirectory, folderName } = input
  const [completed, setCompleted] = useState<CompletedKeyed<InspectCloneUrlResult> | null>(null)
  const [destination, setDestination] = useState<CompletedKeyed<
    InspectCloneDestinationResult | undefined
  > | null>(null)
  const trimmedUrl = urlInput.trim()
  const parsed = completed?.key === trimmedUrl ? completed.value : null
  const effectiveFolder = folderName.trim() || (parsed?.ok ? parsed.repositoryName : '')
  const includeDestination =
    effectiveFolder.length > 0 && clientDestinationIssue(parentDirectory, effectiveFolder) === null
  const destinationKey = `${trimmedUrl}\u0000${parentDirectory}\u0000${effectiveFolder}`

  useEffect(() => {
    if (!active || trimmedUrl.length === 0) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      api
        .repositoryClone({
          action: 'inspect-url',
          url: trimmedUrl,
          ...(includeDestination ? { parentDirectory, folderName: effectiveFolder } : {}),
        })
        .then((raw) => {
          if (cancelled) return
          const value: InspectCloneUrlResult = isInspectUrlResult(raw)
            ? raw
            : { ok: false, reason: 'OpenWaggle could not parse this repository URL.' }
          setCompleted({ key: trimmedUrl, value })
          if (value.ok && includeDestination) {
            setDestination({ key: destinationKey, value: value.destination })
          }
        })
        .catch((cause: unknown) => {
          if (cancelled) return
          const reason = ipcFailureMessage(cause, 'Could not inspect this repository URL.')
          setCompleted({ key: trimmedUrl, value: { ok: false, reason } })
        })
    }, INSPECT_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [active, destinationKey, effectiveFolder, includeDestination, parentDirectory, trimmedUrl])

  const inspection = withCurrentDestination(parsed, destination, destinationKey)
  const inspecting = active && trimmedUrl.length > 0 && parsed === null
  return { inspection, inspecting }
}

/** Inspects the destination folder of a repository picked from a connected host. */
export function useHostDestinationInspection(input: {
  readonly active: boolean
  readonly repository: SourceControlRepositoryIdentity | null
  readonly parentDirectory: string
  readonly folderName: string
}) {
  const { active, repository, parentDirectory, folderName } = input
  const [completed, setCompleted] = useState<CompletedKeyed<InspectCloneDestinationResult> | null>(
    null,
  )
  const issue = clientDestinationIssue(parentDirectory, folderName)
  const inspectKey =
    active && repository !== null && issue === null
      ? `${repository.provider}:${repository.host}:${repository.owner}/${repository.repository}\u0000${parentDirectory}\u0000${folderName}`
      : null

  useEffect(() => {
    if (inspectKey === null || repository === null) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      api
        .repositoryClone({ action: 'inspect', parentDirectory, folderName, repository })
        .then((raw) => {
          if (cancelled) return
          const value = isInspectDestinationResult(raw)
            ? raw
            : invalidDestination(
                'OpenWaggle received an unexpected answer while checking this folder.',
              )
          setCompleted({ key: inspectKey, value })
        })
        .catch((cause: unknown) => {
          if (cancelled) return
          const reason = ipcFailureMessage(cause, 'Could not inspect this destination folder.')
          setCompleted({ key: inspectKey, value: invalidDestination(reason) })
        })
    }, INSPECT_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [folderName, inspectKey, parentDirectory, repository])

  const inspection = inspectKey !== null && completed?.key === inspectKey ? completed.value : null
  const inspecting = inspectKey !== null && inspection === null
  return { inspection, inspecting }
}
