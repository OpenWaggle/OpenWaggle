import type { WorkingPath } from '@shared/types/brand'
import type {
  ChangeRequestPreflightPayload,
  ChangeRequestPreflightResult,
  ChangeRequestTemplate,
  ChangeRequestWritingConventions,
  SourceControlProviderId,
} from '@shared/types/git'
import {
  buildHostedChangeRequestUrl,
  repositoryUrlFromChangeRequestUrl,
} from '@shared/utils/change-request-browser-url'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'

const PREFLIGHT_PAYLOAD_DEBOUNCE_MS = 250
const PREFLIGHT_STALE_TIME_MS = 10_000

interface SettledPreflightInput {
  readonly sessionId: string
  readonly workingPath: WorkingPath
  readonly provider: SourceControlProviderId | null
  readonly headRef: string
  readonly baseRef: string | undefined
  readonly createFeatureBranch: boolean | undefined
}

export interface ChangeRequestPreflightView {
  readonly status: 'checking' | 'ready' | 'blocked'
  readonly message: string
  readonly nativeCreationBlocked: boolean
  readonly browserUrl: string | null
  readonly plannedHeadRef: string | null
  readonly templates?: readonly ChangeRequestTemplate[]
  readonly writingConventions?: ChangeRequestWritingConventions
}

function sameCapabilityInput(
  left: SettledPreflightInput,
  sessionId: string,
  workingPath: WorkingPath,
  provider: SourceControlProviderId | null,
  payload: ChangeRequestPreflightPayload,
) {
  return (
    left.sessionId === sessionId &&
    String(left.workingPath) === String(workingPath) &&
    left.provider === provider &&
    left.headRef === payload.headRef &&
    left.baseRef === payload.baseRef &&
    left.createFeatureBranch === payload.createFeatureBranch
  )
}

function useSettledPreflightInput(
  sessionId: string,
  workingPath: WorkingPath,
  provider: SourceControlProviderId | null,
  payload: ChangeRequestPreflightPayload,
) {
  const path = String(workingPath)
  const [settled, setSettled] = useState<SettledPreflightInput>(() => ({
    sessionId,
    workingPath,
    provider,
    headRef: payload.headRef,
    baseRef: payload.baseRef,
    createFeatureBranch: payload.createFeatureBranch,
  }))
  const scopeIsSettled = settled.sessionId === sessionId && String(settled.workingPath) === path
  const capabilityIsSettled = sameCapabilityInput(
    settled,
    sessionId,
    workingPath,
    provider,
    payload,
  )
  const headRef = payload.headRef
  const baseRef = payload.baseRef
  const createFeatureBranch = payload.createFeatureBranch
  // Another Session or repository settles at once; only edits to the same one wait out the debounce.
  if (!scopeIsSettled) {
    setSettled({ sessionId, workingPath, provider, headRef, baseRef, createFeatureBranch })
  }

  useEffect(() => {
    const next = {
      sessionId,
      workingPath,
      provider,
      headRef,
      baseRef,
      createFeatureBranch,
    } satisfies SettledPreflightInput
    if (!scopeIsSettled || capabilityIsSettled) return
    const timer = window.setTimeout(() => setSettled(next), PREFLIGHT_PAYLOAD_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [
    sessionId,
    workingPath,
    provider,
    headRef,
    baseRef,
    createFeatureBranch,
    scopeIsSettled,
    capabilityIsSettled,
  ])

  return settled
}

function changeRequestPreflightQueryOptions(input: SettledPreflightInput, enabled: boolean) {
  return queryOptions({
    queryKey: ['change-request-preflight', input] as const,
    queryFn: () =>
      api.preflightChangeRequest(input.workingPath, {
        headRef: input.headRef,
        ...(input.baseRef === undefined ? {} : { baseRef: input.baseRef }),
        ...(input.createFeatureBranch === undefined
          ? {}
          : { createFeatureBranch: input.createFeatureBranch }),
        title: '',
        body: '',
        draft: false,
      }),
    enabled,
    retry: false,
    staleTime: PREFLIGHT_STALE_TIME_MS,
  })
}

function browserUrlForCurrentPayload(
  result: ChangeRequestPreflightResult,
  payload: ChangeRequestPreflightPayload,
) {
  if (!result.provider || !result.browserUrl) return result.browserUrl
  const repositoryUrl = repositoryUrlFromChangeRequestUrl(result.provider.id, result.browserUrl)
  if (!repositoryUrl) return result.browserUrl
  return buildHostedChangeRequestUrl(
    result.provider.id,
    repositoryUrl,
    { ...payload, headRef: result.plannedHeadRef },
    false,
  )
}

/**
 * GitLab's sign-in is glab's own, so its words name the CLI. GitHub and TanStack Source may use a
 * token saved in Settings or a token variable instead, so theirs name the sign-in.
 */
function usesCli(provider: SourceControlProviderId | null | undefined) {
  return provider === 'gitlab'
}

function blockedMessage(result: ChangeRequestPreflightResult) {
  if (!result.readiness.ok) return result.readiness.message
  const terminology = getChangeRequestTerminology(result.provider?.id)
  const host = result.provider?.host
  if (usesCli(result.provider?.id)) {
    return `${terminology.providerName} CLI is not authenticated${host ? ` for ${host}` : ''}.`
  }
  return `Not signed in to ${terminology.providerName}${host ? ` on ${host}` : ''}.`
}

function readyMessage(result: ChangeRequestPreflightResult) {
  if (!result.readiness.ok) return ''
  const terminology = getChangeRequestTerminology(result.provider?.id)
  const account = result.readiness.status.account
  const host = result.provider?.host
  const subject = usesCli(result.provider?.id)
    ? `${terminology.providerName} CLI ready`
    : `Signed in to ${terminology.providerName}`
  if (account) return `${subject} as ${account}.`
  return `${subject}${host ? ` ${usesCli(result.provider?.id) ? 'for' : 'on'} ${host}` : ''}.`
}

function resolvedPreflightView(
  data: ChangeRequestPreflightResult,
  payload: ChangeRequestPreflightPayload,
) {
  const conventions = {
    ...(data.templates && data.templates.length > 0 ? { templates: data.templates } : {}),
    ...(data.writingConventions === undefined
      ? {}
      : { writingConventions: data.writingConventions }),
  }
  const browserUrl = browserUrlForCurrentPayload(data, payload)
  const ready = data.readiness.ok && data.readiness.status.authenticated
  const view: ChangeRequestPreflightView = {
    status: ready ? 'ready' : 'blocked',
    message: ready ? readyMessage(data) : blockedMessage(data),
    nativeCreationBlocked: !ready,
    browserUrl,
    plannedHeadRef: data.plannedHeadRef,
    ...conventions,
  }
  return view
}

export function useChangeRequestPreflight(
  sessionId: string,
  workingPath: WorkingPath,
  expectedProvider: SourceControlProviderId | null | undefined,
  payload: ChangeRequestPreflightPayload,
  blockedReason: string | null = null,
) {
  const provider = expectedProvider ?? null
  const settled = useSettledPreflightInput(sessionId, workingPath, provider, payload)
  const currentPath = String(workingPath)
  const currentInputIsSettled =
    settled.sessionId === sessionId &&
    String(settled.workingPath) === currentPath &&
    sameCapabilityInput(settled, sessionId, workingPath, provider, payload)
  const preflight = useQuery(
    changeRequestPreflightQueryOptions(settled, currentInputIsSettled && blockedReason === null),
  )
  const expected = getChangeRequestTerminology(expectedProvider)

  if (blockedReason) {
    const view: ChangeRequestPreflightView = {
      status: 'blocked',
      message: blockedReason,
      nativeCreationBlocked: true,
      browserUrl: null,
      plannedHeadRef: null,
    }
    return view
  }

  if (!currentInputIsSettled || preflight.isPending) {
    const view: ChangeRequestPreflightView = {
      status: 'checking',
      message: usesCli(expectedProvider)
        ? `Checking ${expected.providerName} CLI…`
        : `Checking your ${expected.providerName} sign-in…`,
      nativeCreationBlocked: true,
      browserUrl: null,
      plannedHeadRef: null,
    }
    return view
  }
  if (preflight.isError || !preflight.data) {
    const view: ChangeRequestPreflightView = {
      status: 'blocked',
      message: `Could not check ${expected.providerName} CLI readiness.`,
      nativeCreationBlocked: true,
      browserUrl: null,
      plannedHeadRef: null,
    }
    return view
  }
  return resolvedPreflightView(preflight.data, payload)
}
