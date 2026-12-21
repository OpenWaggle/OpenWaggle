/**
 * When the migration could not run at all (another process kept its lock past the wait or took it
 * while it ran, or its record or the old state could not be read), OpenWaggle's files it has not
 * migrated yet must not load: in the old format, without the `enabled` overrides, servers the old
 * OpenWaggle had off would start. Each such file is gated as failed until a later run migrates it
 * (`migration-health.ts`). A managed worktree's file is never one: the migration never handles it,
 * so nothing would clear its gate. The caller logs the failure.
 */

import { settledValue } from '@shared/utils/all-in-order'
import { ProcessFileLockLostError, ProcessFileLockTimeoutError } from '../process-file-lock'
import { type McpMigrationFs, nodeMcpMigrationFs } from './migration-fs'
import { recordMcpFileMigrationOutcome } from './migration-health'
import { globalMcpPaths, isInside, managedWorktreesRoot, projectMcpPaths } from './migration-paths'
import { McpMigrationRecord } from './migration-record'
import { keepsEnablement } from './project-spellings'

/** A file behind a link that leads nowhere counts as there: its read fails, it is not absent. */
function exists(fs: McpMigrationFs, filePath: string) {
  return fs.readText(filePath).then(
    (text) => text !== undefined,
    () => true,
  )
}

/** Whether old on/off state waits for this file: unknown while undecided, so assumed. */
async function keepsLegacyState(
  record: McpMigrationRecord | undefined,
  projectPath: string | null,
) {
  const projects = record?.legacyProjects
  if (projects === undefined) return true
  if (projects === null) return false
  return projectPath === null || keepsEnablement(projects, projectPath)
}

/**
 * Gates the scopes' files the record does not list as migrated (read without the lock; all of
 * them when it cannot be read), each with whether old state waits for it.
 */
export async function gateUnmigratedMcpFiles(input: {
  readonly homeDir: string
  readonly projectPaths: readonly (string | null)[]
  readonly error: unknown
  readonly source?: string
  readonly fs?: McpMigrationFs
}) {
  const { homeDir } = input
  const error = input.error instanceof Error ? input.error.message : String(input.error)
  const fs = input.fs ?? nodeMcpMigrationFs
  const record = await McpMigrationRecord.load(fs, homeDir).catch(() => undefined)
  // Both pass by themselves: the next run takes the lock and finishes.
  const cause =
    input.error instanceof ProcessFileLockTimeoutError ||
    input.error instanceof ProcessFileLockLostError
      ? 'wait'
      : 'content'
  const projects = input.projectPaths.filter((projectPath) => projectPath !== null)
  const worktrees = managedWorktreesRoot(homeDir)
  const scopes = [null, ...projects.filter((projectPath) => !isInside(projectPath, worktrees))]
  // Every scope is checked at once, then gated in order: the first failed check is the one thrown.
  const checks = await Promise.allSettled(
    scopes.map(async (projectPath) => {
      const filePath = projectPath
        ? projectMcpPaths(projectPath).openwaggle
        : globalMcpPaths(homeDir).openwaggleGlobal
      if (await record?.isFileMigrated(filePath)) return null
      // A project folder that is gone migrates once it is back; until then nothing is there to
      // load.
      if (projectPath && (await fs.projectFolderGone?.(projectPath))) return null
      const keeps = await keepsLegacyState(record, projectPath)
      // Without old state, an absent file has nothing to convert and nothing to keep from loading.
      if (!keeps && !(await exists(fs, filePath))) return null
      return { filePath, keeps }
    }),
  )
  // Recorded in this order: the record queues each outcome behind the one before.
  await Promise.all(
    checks.flatMap((check) => {
      const gate = settledValue(check)
      if (gate === null) return []
      return recordMcpFileMigrationOutcome(gate.filePath, error, {
        cause,
        keepsLegacyState: gate.keeps,
        ...(input.source ? { source: input.source } : {}),
      })
    }),
  )
}
