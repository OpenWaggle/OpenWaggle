import { Effect } from 'effect'
import type {
  McpConfigurationError,
  McpConfigurationScopeInput,
  McpConfigurationServiceShape,
} from '../../../ports/mcp-configuration-service'
import {
  fileWriteScope,
  type McpLockTimeouts,
  type McpWriteScope,
  mcpWriteRefusal,
  migrateNoting,
  migratePendingKeptProjects,
  type PendingKeptProjects,
  type PendingMcpMigrationLookup,
  serverWriteScope,
} from './mcp-write-refusal'

/**
 * Runs the one-time ADR 0051 migration (global files plus the requested project) before every
 * MCP configuration read or write. Settings and the CLI otherwise read and write files the
 * migration has not handled yet, and the migration a later Run starts would overwrite the user's
 * choices. The migration records each file, so after the first call this costs one record read.
 */
export function migrateBeforeEachCall(
  service: McpConfigurationServiceShape,
  migrate: (projectPath: string | null) => Promise<unknown>,
  options: {
    /**
     * While true (the Session Host drains), a read answers from the current files without the
     * migration, so it never holds the drain open. Writes are refused during a drain anyway.
     */
    readonly skipReadsWhile?: () => boolean
    /** The scope's OpenWaggle file whose migration is still failing, if any. */
    readonly pendingMigration?: PendingMcpMigrationLookup
    /** Kept projects whose migration fails, which a global write migrates again first. */
    readonly pendingKeptProjects?: PendingKeptProjects
    /** The last migration lock timeout (`McpLockTimeouts`), to tell whether a call waited. */
    readonly lockTimeouts?: McpLockTimeouts
  } = {},
) {
  /** Migrates the viewed scope, then `call` with whether that hit a lock timeout. */
  function first<A, E>(
    input: McpConfigurationScopeInput,
    call: (waitedForLock: boolean) => Effect.Effect<A, E>,
  ) {
    return Effect.promise(() =>
      migrateNoting(options.lockTimeouts, () => migrate(input.projectPath)),
    ).pipe(Effect.flatMap((waitedForLock) => Effect.suspend(() => call(waitedForLock))))
  }
  /** The kept projects' pass after the viewed scope's migration (`migratePendingKeptProjects`). */
  const keptPass = (
    input: McpConfigurationScopeInput,
    scope: McpWriteScope,
    waitedForLock: boolean,
  ) =>
    migratePendingKeptProjects(scope, migrate, options.pendingKeptProjects, {
      projectPath: input.projectPath,
      waitedForLock,
    })
  /** A write, once the files it may change are migrated: one made before would be undone. */
  function write(
    input: McpConfigurationScopeInput,
    scope: Effect.Effect<McpWriteScope, McpConfigurationError>,
    call: () => Effect.Effect<void, McpConfigurationError>,
  ) {
    return first(input, (waitedForLock) =>
      Effect.flatMap(scope, (writeScope) =>
        Effect.promise(async () => {
          const waited = await keptPass(input, writeScope, waitedForLock)
          return (
            mcpWriteRefusal(waited) ??
            mcpWriteRefusal(await options.pendingMigration?.(input.projectPath, writeScope))
          )
        }).pipe(Effect.flatMap((refusal) => (refusal ? Effect.fail(refusal) : call()))),
      ),
    )
  }
  /** Where changing the named server writes, from the current files. */
  const serverScope = (input: McpConfigurationScopeInput & { readonly name: string }) =>
    options.pendingMigration
      ? Effect.map(service.getView(input), (view) =>
          serverWriteScope(view.servers.find((server) => server.name === input.name)),
        )
      : Effect.succeed<McpWriteScope>('all')
  return {
    getView: (input) =>
      Effect.suspend(() =>
        options.skipReadsWhile?.()
          ? service.getView(input)
          : first(input, (waitedForLock) => {
              // Started, not awaited: the view never waits for the lock twice, and a later
              // write finds a kept project migrated by then ("open Settings again").
              void keptPass(input, 'global', waitedForLock).catch(() => undefined)
              return service.getView(input)
            }),
      ),
    setServerEnabled: (input) =>
      write(input, input.target === 'project' ? Effect.succeed('all') : serverScope(input), () =>
        service.setServerEnabled(input),
      ),
    setServerExposure: (input) =>
      write(input, serverScope(input), () => service.setServerExposure(input)),
    addServer: (input) =>
      write(input, Effect.succeed(input.scope === 'global' ? 'global' : 'all'), () =>
        service.addServer(input),
      ),
    // Removing a server also removes its orphaned overrides in project files.
    removeServer: (input) =>
      write(input, Effect.succeed('everywhere'), () => service.removeServer(input)),
    removeOrphanedOverride: (input) =>
      write(input, Effect.succeed(fileWriteScope(input.fileId)), () =>
        service.removeOrphanedOverride(input),
      ),
    changed: (filePath) => service.changed(filePath),
    onChange: (listener) => service.onChange(listener),
  } satisfies McpConfigurationServiceShape
}

/**
 * Adds what only the runtime configuration knows to the view, such as a vault secret that cannot
 * be read (that server is left out of every Run), so Settings and `openwaggle mcp doctor` show it.
 * A file's read error that a migration notice quotes is shown once, in that notice.
 */
export function withRuntimeConfigErrors(
  service: McpConfigurationServiceShape,
  runtimeErrors: (projectPath: string | null) => Promise<{
    readonly errors: readonly string[]
    /** Those of `errors` caused by a secret missing from the vault. */
    readonly missingSecretErrors?: readonly string[]
    /** The servers they leave out. */
    readonly missingSecretServers?: readonly string[]
  }>,
) {
  return {
    ...service,
    getView: (input) =>
      Effect.gen(function* () {
        const view = yield* service.getView(input)
        const extra = yield* Effect.promise(() =>
          runtimeErrors(input.projectPath).catch((error: unknown) => {
            const awaited: Awaited<ReturnType<typeof runtimeErrors>> = {
              errors: [error instanceof Error ? error.message : String(error)],
            }
            return awaited
          }),
        )
        // A file's own line goes when a notice quotes it: the notice names the file and what to do.
        const quoted = (error: string) =>
          extra.errors.some((notice) => notice !== error && notice.includes(error))
        const viewErrors = new Set(view.errors)
        const errors = [
          ...view.errors.filter((error) => !quoted(error)),
          ...extra.errors.filter((error) => !viewErrors.has(error)),
        ]
        const missing = extra.missingSecretErrors ?? []
        const servers = extra.missingSecretServers ?? []
        return {
          ...view,
          errors,
          ...(missing.length > 0 ? { missingSecretErrors: missing } : {}),
          ...(servers.length > 0 ? { missingSecretServers: servers } : {}),
        }
      }),
  } satisfies McpConfigurationServiceShape
}
