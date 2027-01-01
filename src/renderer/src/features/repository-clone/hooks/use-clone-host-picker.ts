import type {
  CloneHostRepositoryItem,
  CloneHostSummary,
  ListCloneHostRepositoriesResult,
  ListCloneHostsResult,
} from '@shared/types/repository-clone'
import { useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import type { CloneHostsState } from '../model/clone-source'

const SEARCH_DEBOUNCE_MS = 220
const REPOSITORY_LIST_LIMIT = 50

function isHostsResult(value: unknown): value is ListCloneHostsResult {
  return (
    typeof value === 'object' && value !== null && 'hosts' in value && Array.isArray(value.hosts)
  )
}

function isRepositoriesResult(value: unknown): value is ListCloneHostRepositoriesResult {
  return (
    typeof value === 'object' && value !== null && 'ok' in value && typeof value.ok === 'boolean'
  )
}

function hostKeyOf(host: CloneHostSummary) {
  return `${host.provider}:${host.host}`
}

function listingFailure(message: string) {
  const result: ListCloneHostRepositoriesResult = { ok: false, code: 'unknown', message }
  return result
}

function sameRepository(a: CloneHostRepositoryItem, b: CloneHostRepositoryItem) {
  return (
    a.provider === b.provider &&
    a.host === b.host &&
    a.owner === b.owner &&
    a.repository === b.repository
  )
}

/**
 * The chosen repository as the current listing shows it. Nothing is chosen while another listing
 * is still loading, and once a successful listing omits it the choice is dropped (see below).
 */
function visibleSelection(
  selected: CloneHostRepositoryItem | null,
  result: ListCloneHostRepositoriesResult | null,
) {
  if (selected === null || result === null) return null
  if (!result.ok) return selected
  return result.repositories.find((repo) => sameRepository(repo, selected)) ?? null
}

/** The choice once `result` arrived: dropped when a successful listing does not hold it. */
function selectionAfterListing(
  selected: CloneHostRepositoryItem | null,
  result: ListCloneHostRepositoriesResult,
) {
  if (selected === null || !result.ok) return selected
  return result.repositories.some((repo) => sameRepository(repo, selected)) ? selected : null
}

interface CompletedKeyed<T> {
  readonly key: string
  readonly value: T
}

const HOSTS_NOT_LOADED: CloneHostsState = { loaded: false, hosts: [], error: null }

/** Lists the connected hosts, then the repositories of the chosen host as the search text settles. */
export function useCloneHostPicker(active: boolean) {
  const [hostsState, setHostsState] = useState<CloneHostsState>(HOSTS_NOT_LOADED)
  const [selectedHostKey, setSelectedHostKey] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [completed, setCompleted] =
    useState<CompletedKeyed<ListCloneHostRepositoriesResult> | null>(null)
  const [selectedRepo, setSelectedRepo] = useState<CloneHostRepositoryItem | null>(null)

  useEffect(() => {
    let cancelled = false
    api
      .repositoryClone({ action: 'list-hosts' })
      .then((raw) => {
        if (cancelled) return
        setHostsState({ loaded: true, hosts: isHostsResult(raw) ? raw.hosts : [], error: null })
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        const error = ipcFailureMessage(cause, 'Could not read connected source-control hosts.')
        setHostsState({ loaded: true, hosts: [], error })
      })
    return () => {
      cancelled = true
    }
  }, [])

  const activeHost =
    hostsState.hosts.find((host) => hostKeyOf(host) === selectedHostKey) ??
    hostsState.hosts[0] ??
    null
  const trimmedQuery = searchQuery.trim()
  const listKey = activeHost === null ? null : `${hostKeyOf(activeHost)}\u0000${trimmedQuery}`

  useEffect(() => {
    if (!active || activeHost === null || listKey === null) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      api
        .repositoryClone({
          action: 'list-repositories',
          provider: activeHost.provider,
          host: activeHost.host,
          ...(trimmedQuery.length === 0 ? {} : { query: trimmedQuery }),
          limit: REPOSITORY_LIST_LIMIT,
        })
        .then((raw) => {
          if (cancelled) return
          const value = isRepositoriesResult(raw)
            ? raw
            : listingFailure('OpenWaggle received an unexpected answer while listing repositories.')
          setCompleted({ key: listKey, value })
          setSelectedRepo((current) => selectionAfterListing(current, value))
        })
        .catch((cause: unknown) => {
          if (cancelled) return
          const message = ipcFailureMessage(cause, 'Could not list repositories for this host.')
          setCompleted({ key: listKey, value: listingFailure(message) })
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [active, activeHost, listKey, trimmedQuery])

  const repositoriesResult = listKey !== null && completed?.key === listKey ? completed.value : null
  const loadingRepositories = active && activeHost !== null && repositoriesResult === null

  // A search that hides the chosen row takes the choice, and its "Already added" callout, with
  // it for good (`selectionAfterListing`); the listing's own item is the freshest answer.
  const visibleRepo = visibleSelection(selectedRepo, repositoriesResult)

  function selectHost(host: CloneHostSummary) {
    setSelectedHostKey(hostKeyOf(host))
    setSelectedRepo(null)
  }

  return {
    hostsState,
    activeHost,
    searchQuery,
    setSearchQuery,
    repositoriesResult,
    loadingRepositories,
    selectedRepo: visibleRepo,
    setSelectedRepo,
    selectHost,
  }
}
