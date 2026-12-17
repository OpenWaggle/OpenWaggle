import { realLocation } from '../config/mcp-config-files'
import type {
  McpPoolServerStatus,
  SessionConnections,
  McpPoolConnectionState,
} from './mcp-session-connection-pool-types'

/** A project by its real folder; `null` for Sessions with no project. */
function realProject(projectPath: string | null) {
  return projectPath === null ? Promise.resolve(null) : realLocation(projectPath)
}

/** Each server's clients, error and stderr of one Session, for Settings. */
export function poolServerStatus(session: SessionConnections | undefined) {
  if (!session) return [] satisfies McpPoolServerStatus[]
  return [...session.servers].map(([name, { connection }]) => ({
    name,
    clients: connection.attachedLeases,
    ...(connection.lastError ? { lastError: connection.lastError } : {}),
    stderrTail: connection.stderrTail,
  })) satisfies McpPoolServerStatus[]
}

/**
 * The open connections to one server identity of the project's Sessions (`null`: Sessions with
 * no project), read without sending anything, touching recency, or handing a connection out: a
 * connection stays its Session's alone. Another project's Session connects on its own, so its
 * connection says nothing about the server there (ADR 0051). Nor does a connection still serving
 * the server's catalog without having started it (D1.3): Settings then shows the last check.
 */
export async function connectionStatesOf(
  sessions: Iterable<SessionConnections>,
  identity: string,
  projectPath: string | null,
) {
  const open = [...sessions].flatMap((session) =>
    [...session.servers.values()].filter(
      (server) =>
        server.identity === identity &&
        !server.connection.isClosed &&
        !server.connection.isServingCatalog,
    ),
  )
  // By real folder, however either is spelled: a Run records the Session's spelling (perhaps
  // through a link) and Settings sends the real path.
  const [wanted, ...projects] = await Promise.all([
    realProject(projectPath),
    ...open.map((server) => realProject(server.projectPath)),
  ])
  const state: McpPoolConnectionState[] = open
    .filter((_server, index) => projects[index] === wanted)
    .map(({ connection }) => ({
      ready: connection.isReady,
      ...(connection.lastError ? { lastError: connection.lastError } : {}),
    }))
  return state
}
