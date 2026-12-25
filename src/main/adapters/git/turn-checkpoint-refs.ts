import { turnCheckpointSessionNamespace } from '@shared/utils/turn-checkpoint-ref'
import { runChildProcess } from './child-process-run'
import { gitChildEnvironment } from './git-child-environment'
import { pathNotFound } from './platform-files'
import { reachesNoRepository } from './repository-discovery-failures'
import { gitFailureReason, runGit, type GitExecResult } from './run-git'

const STDERR_LIMIT = 500

export interface CheckpointRefSnapshot {
  readonly name: string
  readonly objectId: string
}

async function updateRefsAtomically(projectPath: string, commands: readonly string[]) {
  const updated = await runChildProcess('git', ['update-ref', '--stdin'], {
    cwd: projectPath,
    env: gitChildEnvironment(),
    input: `start\n${commands.join('\n')}\nprepare\ncommit\n`,
  })
  if (updated.error !== null) throw updated.error
  const code = updated.exit?._tag === 'Exited' ? updated.exit.code : null
  if (code !== 0) {
    throw new Error(
      updated.stderr.trim() || `git update-ref failed with exit code ${String(code)}.`,
    )
  }
}

function parseRefSnapshots(stdout: string) {
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const separator = line.indexOf(' ')
      if (separator < 1) throw new Error('Git returned an invalid checkpoint ref record.')
      return { name: line.slice(0, separator), objectId: line.slice(separator + 1) }
    })
}

/**
 * The refs a failed listing leaves to delete: none in a folder Git reaches no repository through
 * (`reachesNoRepository`: a removed worktree's `.git` file included, whatever the Git version), and
 * none in a project folder that no longer exists, as they went with it (#634). Any other failure
 * rejects with why Git failed: Git that could not start writes no stderr, and the bare "Could not
 * list" left a pending deletion failing at every Host start with nothing to go on.
 *
 * Git 2.56's `error reading '<.git>'` counts as no repository, as Git 2.53 walked past that
 * `.git`, but Git writes it for any failure to `stat` `.git`, such as a symbolic link into a
 * folder the person may not enter. The repository may still be there, so its checkpoint refs may
 * stay after the Session is deleted: the deletion completes rather than fail at every Host start.
 */
async function refsAfterFailedListing(
  projectPath: string,
  sessionId: string,
  listed: GitExecResult,
) {
  if (reachesNoRepository(listed.stderr)) return []
  // A folder that may be there but cannot be looked at keeps its refs: Git's reason is the one told.
  if (await pathNotFound(projectPath).catch(() => false)) return []
  const stderr = boundedStderr(listed.stderr)
  throw new Error(
    `Could not list turn checkpoint refs for Session ${sessionId}: ${gitFailureReason(listed)}${stderr ? `: ${stderr}` : '.'}`,
  )
}

/** Git's own words, at most `STDERR_LIMIT` characters, so a hook's output cannot flood a log line. */
function boundedStderr(stderr: string) {
  const trimmed = stderr.trim()
  return trimmed.length > STDERR_LIMIT ? `${trimmed.slice(0, STDERR_LIMIT - 1)}…` : trimmed
}

/**
 * Delete every Turn checkpoint anchor ref belonging to a session atomically.
 *
 * Snapshot commits hold a full tree of the working copy, including untracked files, and the
 * anchor refs keep them permanently reachable: verified that a ref under this namespace
 * survives worktree removal, branch deletion and `git gc --prune=now`. Deleting only the DB
 * rows when a session died therefore leaked those objects into the user's real repository
 * forever, with no way to reclaim the space.
 *
 * Deletes the whole per-session namespace rather than a list of turn ids, so refs whose rows
 * were already pruned (or never recorded) are collected too.
 */
export async function deleteSessionTurnCheckpointRefs(
  projectPath: string,
  sessionId: string,
  beforeDelete?: (refs: readonly CheckpointRefSnapshot[]) => Promise<void>,
) {
  const namespace = turnCheckpointSessionNamespace(sessionId)
  const listed = await runGit(
    projectPath,
    ['for-each-ref', '--format=%(refname) %(objectname)', namespace],
    { env: { LC_ALL: 'C' } },
  )
  if (listed.code !== 0) {
    const refs: readonly CheckpointRefSnapshot[] = await refsAfterFailedListing(
      projectPath,
      sessionId,
      listed,
    )
    await beforeDelete?.(refs)
    return refs
  }

  const refs = parseRefSnapshots(listed.stdout)
  await beforeDelete?.(refs)
  if (refs.length === 0) return [] satisfies readonly CheckpointRefSnapshot[]
  await updateRefsAtomically(
    projectPath,
    refs.map((ref) => `delete ${ref.name} ${ref.objectId}`),
  )
  return refs
}

export async function restoreSessionTurnCheckpointRefs(
  projectPath: string,
  refs: readonly CheckpointRefSnapshot[],
) {
  if (refs.length === 0) return
  await updateRefsAtomically(
    projectPath,
    refs.map((ref) => `create ${ref.name} ${ref.objectId}`),
  )
}
