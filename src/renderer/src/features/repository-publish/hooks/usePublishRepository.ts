import type {
  RepositoryOwner,
  RepositoryPublishHostOption,
  RepositoryPublishInspectResult,
  RepositoryPublishRequest,
  RepositoryPublishResult,
  RepositoryPublishVisibility,
} from '@shared/types/repository-publish'
import { validateRepositoryPublishName } from '@shared/utils/repository-publish-name'
import { useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'

export function publishHostOptionKey(
  option: Pick<RepositoryPublishHostOption, 'provider' | 'host'>,
) {
  return `${option.provider}:${option.host}`
}

export function publishOwnerOptionKey(
  owner: Pick<RepositoryOwner, 'kind' | 'login' | 'namespaceId'>,
) {
  return `${owner.kind}:${owner.login}:${owner.namespaceId ?? ''}`
}

interface InspectSnapshot {
  readonly requestKey: string
  readonly inspection: RepositoryPublishInspectResult | null
  readonly error: string | null
}

function isInspectResult(value: unknown): value is RepositoryPublishInspectResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    (value.status === 'ready' || value.status === 'unavailable')
  )
}

function isPublishResult(value: unknown): value is RepositoryPublishResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    (value.status === 'published' ||
      value.status === 'partial-failure' ||
      value.status === 'cancelled' ||
      value.status === 'failed')
  )
}

function buildPublishRequest(input: {
  readonly projectPath: string
  readonly host: RepositoryPublishHostOption
  readonly owner: RepositoryOwner
  readonly name: string
  readonly visibility: RepositoryPublishVisibility
  readonly description: string
}) {
  const trimmedDescription = input.description.trim()
  const request: RepositoryPublishRequest = {
    projectPath: input.projectPath,
    provider: input.host.provider,
    host: input.host.host,
    owner: input.owner.login,
    ownerKind: input.owner.kind,
    ...(input.owner.namespaceId === undefined ? {} : { namespaceId: input.owner.namespaceId }),
    name: input.name.trim(),
    visibility: input.visibility,
    ...(trimmedDescription.length === 0 ? {} : { description: trimmedDescription }),
  }
  return request
}

function resolveSelection(
  inspection: Extract<RepositoryPublishInspectResult, { readonly status: 'ready' }> | null,
  hostKey: string,
  ownerKey: string,
) {
  const selectedHost =
    inspection?.hosts.find((entry) => publishHostOptionKey(entry) === hostKey) ??
    inspection?.hosts[0] ??
    null
  const selectedOwner =
    selectedHost?.owners.find((owner) => publishOwnerOptionKey(owner) === ownerKey) ??
    selectedHost?.owners[0] ??
    null
  return { selectedHost, selectedOwner }
}

/** The inspection for the current request, or nothing while that request is still loading. */
function settledInspection(snapshot: InspectSnapshot | null, requestKey: string) {
  if (snapshot === null || snapshot.requestKey !== requestKey) {
    return { inspecting: true, inspection: null, inspectError: null, readyInspection: null }
  }
  const { inspection, error } = snapshot
  return {
    inspecting: false,
    inspection,
    inspectError: error,
    readyInspection: inspection?.status === 'ready' ? inspection : null,
  }
}

function canSubmitPublish(input: {
  readonly busy: boolean
  readonly selectedHost: RepositoryPublishHostOption | null
  readonly selectedOwner: RepositoryOwner | null
  readonly nameError: string | null
}) {
  if (input.busy || input.nameError !== null) return false
  return (
    input.selectedHost !== null && input.selectedOwner !== null && !input.selectedHost.ownersError
  )
}

function useInspectSnapshot(projectPath: string, requestKey: string) {
  const [snapshot, setSnapshot] = useState<InspectSnapshot | null>(null)
  useEffect(() => {
    let cancelled = false
    void api
      .publishRepository({ action: 'inspect', projectPath, includeOwners: true })
      .then((result) => {
        if (cancelled) return
        setSnapshot(
          isInspectResult(result)
            ? { requestKey, inspection: result, error: null }
            : {
                requestKey,
                inspection: null,
                error: 'Could not inspect this repository for publishing.',
              },
        )
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setSnapshot({
          requestKey,
          inspection: null,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    return () => {
      cancelled = true
    }
  }, [projectPath, requestKey])
  return snapshot
}

const UNEXPECTED_PUBLISH_RESPONSE: RepositoryPublishResult = {
  status: 'failed',
  code: 'unknown',
  message: 'OpenWaggle received an unexpected response while publishing.',
}

function publishFailure(error: unknown) {
  const failed: RepositoryPublishResult = {
    status: 'failed',
    code: 'unknown',
    message: error instanceof Error ? error.message : String(error),
  }
  return failed
}

/** Sends one publish request; the main process asks for confirmation before anything is written. */
function usePublishSubmission(
  onPublished:
    | ((result: Extract<RepositoryPublishResult, { readonly status: 'published' }>) => void)
    | undefined,
) {
  const [submitting, setSubmitting] = useState(false)
  const [publishResult, setPublishResult] = useState<RepositoryPublishResult | null>(null)

  async function send(request: RepositoryPublishRequest) {
    setSubmitting(true)
    setPublishResult(null)
    try {
      const outcome = await api.publishRepository({ action: 'publish', request })
      const next = isPublishResult(outcome) ? outcome : UNEXPECTED_PUBLISH_RESPONSE
      setPublishResult(next)
      if (next.status === 'published') onPublished?.(next)
    } catch (error) {
      setPublishResult(publishFailure(error))
    } finally {
      setSubmitting(false)
    }
  }

  return { submitting, publishResult, setPublishResult, send }
}

export function usePublishRepository({
  projectPath,
  onPublished,
}: {
  readonly projectPath: string
  readonly onPublished?: (
    result: Extract<RepositoryPublishResult, { readonly status: 'published' }>,
  ) => void
}) {
  const [reloadToken, setReloadToken] = useState(0)
  const requestKey = `${projectPath}:${String(reloadToken)}`
  const snapshot = useInspectSnapshot(projectPath, requestKey)

  const [selectedHostKey, setSelectedHostKey] = useState('')
  const [selectedOwnerKey, setSelectedOwnerKey] = useState('')
  const [nameOverride, setNameOverride] = useState<string | null>(null)
  const [nameTouched, setNameTouched] = useState(false)
  const [visibility, setVisibility] = useState<RepositoryPublishVisibility>('private')
  const [description, setDescription] = useState('')
  const { submitting, publishResult, setPublishResult, send } = usePublishSubmission(onPublished)

  const { inspecting, inspection, inspectError, readyInspection } = settledInspection(
    snapshot,
    requestKey,
  )
  const { selectedHost, selectedOwner } = resolveSelection(
    readyInspection,
    selectedHostKey,
    selectedOwnerKey,
  )

  const name = nameOverride ?? readyInspection?.suggestedName ?? ''
  const rawNameError = validateRepositoryPublishName(name)
  const canSubmit = canSubmitPublish({
    busy: inspecting || submitting,
    selectedHost,
    selectedOwner,
    nameError: rawNameError,
  })

  function selectHost(nextKey: string) {
    setSelectedHostKey(nextKey)
    setPublishResult(null)
    const nextHost = readyInspection?.hosts.find((entry) => publishHostOptionKey(entry) === nextKey)
    const firstOwner = nextHost?.owners[0]
    setSelectedOwnerKey(firstOwner ? publishOwnerOptionKey(firstOwner) : '')
  }

  function updateName(nextName: string) {
    setNameOverride(nextName)
    setNameTouched(true)
    if (publishResult?.status === 'failed') setPublishResult(null)
  }

  async function submit() {
    setNameTouched(true)
    if (!canSubmit || !selectedHost || !selectedOwner) return
    await send(
      buildPublishRequest({
        projectPath,
        host: selectedHost,
        owner: selectedOwner,
        name,
        visibility,
        description,
      }),
    )
  }

  return {
    inspecting,
    inspectError,
    inspection,
    readyInspection,
    selectedHost,
    selectedHostKey: selectedHost ? publishHostOptionKey(selectedHost) : '',
    selectedOwner,
    selectedOwnerKey: selectedOwner ? publishOwnerOptionKey(selectedOwner) : '',
    name,
    nameError: nameTouched ? rawNameError : null,
    visibility,
    description,
    submitting,
    publishResult,
    canSubmit,
    selectHost,
    selectOwner: (nextKey: string) => {
      setSelectedOwnerKey(nextKey)
      setPublishResult(null)
    },
    updateName,
    updateVisibility: (nextVisibility: RepositoryPublishVisibility) => {
      setVisibility(nextVisibility)
      if (publishResult?.status === 'cancelled') setPublishResult(null)
    },
    updateDescription: setDescription,
    retryInspect: () => {
      setPublishResult(null)
      setReloadToken((value) => value + 1)
    },
    submit,
  }
}

export type PublishRepositoryState = ReturnType<typeof usePublishRepository>
