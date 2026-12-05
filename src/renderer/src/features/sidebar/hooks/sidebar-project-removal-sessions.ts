import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import {
  SESSION_QUERY_CONTRACT_VERSION,
  SESSION_QUERY_DISCOVERY_LIMIT,
} from '@shared/types/session-query'
import { loadInBatches } from '@shared/utils/batches'
import { api } from '@/shared/lib/ipc'

const SESSION_HYDRATION_BATCH_SIZE = 100

type SessionListFilter =
  | { readonly projectPath: string; readonly archived: boolean }
  /** Archived Workers included. */
  | { readonly parentSessionId: SessionId }

async function listSessionIds(filter: SessionListFilter) {
  const ids: SessionId[] = []
  let cursor: string | undefined
  do {
    const response = await api.querySessionControl({
      contractVersion: SESSION_QUERY_CONTRACT_VERSION,
      requestId: crypto.randomUUID(),
      query: {
        operation: 'list',
        ...filter,
        limit: SESSION_QUERY_DISCOVERY_LIMIT,
        ...(cursor ? { cursor } : {}),
      },
    })
    if (response.outcome.operation !== 'list' || !('sessions' in response.outcome)) {
      throw new Error('Project Session listing returned an unexpected response.')
    }
    ids.push(...response.outcome.sessions.map((session) => SessionId(session.sessionId)))
    cursor = response.outcome.nextCursor
  } while (cursor)
  return ids
}

function sessionSummaries(ids: readonly SessionId[]) {
  return loadInBatches(ids, SESSION_HYDRATION_BATCH_SIZE, (batch) => api.listSessionsByIds(batch))
}

/** The Sessions in the project, archived ones included. */
export async function listProjectSessionSummaries(path: string) {
  const [active, archived] = await Promise.all([
    listSessionIds({ projectPath: path, archived: false }),
    listSessionIds({ projectPath: path, archived: true }),
  ])
  return sessionSummaries([...active, ...archived])
}

/** How many of `sessions` are Workers of each Session. */
function listedWorkerCounts(sessions: readonly SessionSummary[]) {
  const counts = new Map<string, number>()
  for (const session of sessions) {
    const parent = session.lineage?.parentSessionId
    if (parent) counts.set(String(parent), (counts.get(String(parent)) ?? 0) + 1)
  }
  return counts
}

/**
 * The Workers under the project's Sessions that are not in the project, at any depth. A Chat
 * moved to the project keeps the Workers it had in its Chat folder, in no project (ADR 0076), and
 * deleting the Chat deletes them with it.
 */
async function listWorkersOutsideProject(projectSessions: readonly SessionSummary[]) {
  const listed = [...projectSessions]
  const known = new Set(listed.map((session) => String(session.id)))
  const outside: SessionSummary[] = []
  let parents: readonly SessionSummary[] = projectSessions
  while (parents.length > 0) {
    const counts = listedWorkerCounts(listed)
    const listings = await Promise.all(
      parents
        .filter(
          (parent) =>
            (parent.lineage?.directWorkerCount ?? 0) > (counts.get(String(parent.id)) ?? 0),
        )
        .map((parent) => listSessionIds({ parentSessionId: parent.id })),
    )
    const workerIds: SessionId[] = []
    for (const id of listings.flat()) {
      if (known.has(String(id))) continue
      known.add(String(id))
      workerIds.push(id)
    }
    const workers = await sessionSummaries(workerIds)
    outside.push(...workers)
    listed.push(...workers)
    parents = workers
  }
  return outside
}

/**
 * What Remove project deletes: the project's Sessions, and the Workers under them outside it,
 * which go with their Session.
 */
export async function listProjectRemovalSessions(path: string) {
  const projectSessions = await listProjectSessionSummaries(path)
  const workersOutsideProject = await listWorkersOutsideProject(projectSessions)
  return {
    projectSessions,
    workersOutsideProject,
    all: [...projectSessions, ...workersOutsideProject],
  }
}
