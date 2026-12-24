import { SessionId, type WorkingPath } from '@shared/types/brand'
import type {
  ChangeRequestMergeMethod,
  ChangeRequestPanelResult,
  MergeChangeRequestResult,
  VcsChangeRequest,
  VcsChangeRequestDetails,
} from '@shared/types/git'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { invalidateVcsStatus } from '@/features/git'
import { refetchFailedReadOnFocus, retryFailedRead } from '@/queries/failed-read-retry'
import { queryKeys } from '@/queries/query-keys'
import { changeRequestQueryKeys } from '@/queries/linked-change-request-keys'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { mergeUnavailableReason } from '../model/change-request-merge-blockers'
import { providerName, requestNoun } from './inspector-links'

const logger = createRendererLogger('change-request-panel')

interface ChangeRequestPanelControllerInput {
  readonly sessionId: string | null
  readonly workingPath: WorkingPath | null
  readonly requestUrl: string | null
  readonly open: boolean
  /** The Session links this URL as a plain link: no driver reads its host, so nothing is read. */
  readonly plainLink?: boolean
}

function panelQueryOptions(input: ChangeRequestPanelControllerInput, bound: boolean) {
  return queryOptions({
    queryKey: [
      ...queryKeys.changeRequestPanels,
      input.sessionId,
      input.workingPath,
      input.requestUrl,
    ] as const,
    enabled: bound,
    refetchInterval: (query) => retryFailedRead(query),
    refetchOnWindowFocus: refetchFailedReadOnFocus,
    queryFn: () => {
      if (!input.sessionId || !input.workingPath || !input.requestUrl) {
        throw new Error('The request is not bound to an opened Session.')
      }
      return api.getChangeRequestPanel(
        SessionId(input.sessionId),
        input.workingPath,
        input.requestUrl,
      )
    },
  })
}

/**
 * The picker's requests in the Host's order (the Session's links, main first), the selected one
 * where the Host put it, or first when the Host left it out.
 */
function uniqueRequests(
  selected: VcsChangeRequestDetails | null,
  requests: readonly VcsChangeRequest[],
) {
  if (!selected) return []
  const listed = requests.some((item) => item.url === selected.url)
  const all = listed ? requests : [selected, ...requests]
  return [...new Map(all.map((item) => [item.url, item])).values()]
}

function mergeOutcomeMessage(response: MergeChangeRequestResult) {
  if (!response.ok) return response.message
  return response.changeRequest.state === 'merged'
    ? 'Merge completed.'
    : 'Merge submitted. The request remains open while the provider processes it.'
}

function isPanelBound(input: ChangeRequestPanelControllerInput) {
  return Boolean(
    input.open && input.sessionId && input.workingPath && input.requestUrl && !input.plainLink,
  )
}

function effectiveMergeMethod(
  selected: VcsChangeRequestDetails | null,
  method: ChangeRequestMergeMethod,
) {
  if (!selected) return 'merge'
  return selected.merge.methods.includes(method) ? method : (selected.merge.methods[0] ?? 'merge')
}

/** Why Merge cannot run for the selected request, in the words the Overview's verdict uses. */
function mergeDisabledReason(result: ChangeRequestPanelResult | undefined) {
  const snapshot = result?.ok ? result.snapshot : null
  if (!snapshot?.selected) return null
  const provider = snapshot.provider.id
  return mergeUnavailableReason(
    snapshot.selected,
    providerName(provider, snapshot.selected.url),
    requestNoun(provider),
  )
}

function derivePanelView(
  result: ChangeRequestPanelResult | undefined,
  method: ChangeRequestMergeMethod,
) {
  const snapshot = result?.ok ? result.snapshot : null
  const selected = snapshot?.selected ?? null
  const disabledReason = mergeDisabledReason(result)
  return {
    effectiveMethod: effectiveMergeMethod(selected, method),
    // A merge pins the head commit, so one the host has not given cannot be merged either.
    mergeAllowed: selected !== null && disabledReason === null,
    mergeDisabledReason: disabledReason,
    requests: uniqueRequests(selected, snapshot?.changeRequests ?? []),
    selected,
    snapshot,
  }
}

export function useChangeRequestPanelController(input: ChangeRequestPanelControllerInput) {
  const [method, setMethod] = useState<ChangeRequestMergeMethod>('merge')
  const [merging, setMerging] = useState(false)
  const [mergeMessage, setMergeMessage] = useState<string | null>(null)
  const mergingRef = useRef(false)
  const bound = isPanelBound(input)
  const query = useQuery(panelQueryOptions(input, bound))
  const queryClient = useQueryClient()
  const result = query.data
  const view = derivePanelView(result, method)

  async function merge() {
    if (
      !input.sessionId ||
      !input.workingPath ||
      !view.selected?.headCommit ||
      mergingRef.current
    ) {
      return
    }
    mergingRef.current = true
    setMerging(true)
    setMergeMessage(null)
    try {
      const response = await api.mergeChangeRequest(SessionId(input.sessionId), input.workingPath, {
        url: view.selected.url,
        expectedHeadCommit: view.selected.headCommit,
        method: view.effectiveMethod,
      })
      setMergeMessage(mergeOutcomeMessage(response))
      if (response.ok) await query.refetch()
    } catch (cause) {
      setMergeMessage(ipcFailureMessage(cause, 'Merge failed unexpectedly.'))
    } finally {
      mergingRef.current = false
      setMerging(false)
    }
  }

  /** Reads the tabs' checks and conversation again, where a tab shows them. */
  async function refreshReads() {
    const url = input.requestUrl
    if (url === null) return
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: changeRequestQueryKeys.changeRequestChecks(url) }),
      queryClient.invalidateQueries({
        queryKey: changeRequestQueryKeys.changeRequestConversation(url),
      }),
    ])
  }

  /** Drops the Host's cached source-control answers, then reloads the inspector. */
  async function recheckSourceControl() {
    const workingPath = input.workingPath
    if (!workingPath) {
      await query.refetch()
      return
    }
    await api.refreshSourceControlStatus(workingPath).catch((error: unknown) => {
      logger.warn('Could not drop the source-control status cache', { error: String(error) })
    })
    // A fix made here also reaches the Session Summary and Diff panel showing this tree.
    await Promise.all([query.refetch(), invalidateVcsStatus(workingPath), refreshReads()])
  }

  function refresh() {
    if (!bound || query.isFetching) return
    void query.refetch()
    void refreshReads()
  }

  return {
    bound,
    ...view,
    recheckSourceControl,
    refresh,
    /** Session web-link owner, so the provider page opens wherever the user's links open. */
    ownerKey: input.sessionId ?? '',
    requestUrl: input.requestUrl,
    terminal:
      input.sessionId && input.workingPath
        ? { ownerKey: input.sessionId, cwd: String(input.workingPath) }
        : null,
    merge: () => void merge(),
    mergeMessage,
    merging,
    query,
    result,
    setMethod,
  }
}

export type ChangeRequestPanelController = ReturnType<typeof useChangeRequestPanelController>
