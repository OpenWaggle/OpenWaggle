import { SessionManager } from '@earendil-works/pi-coding-agent'
import { SESSION_WORKTREE_MISSING_MESSAGE } from '@shared/domain/session-worktree-messages'
import type { SessionDetail } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'
import { runPlatformEffect } from '../../../platform/platform-services'
import { measureSyncSpan } from '../../../utils/sync-stall-attribution'
import { pathExists as folderExists } from '../pi-file-info'
import { isInsideProjectLocation, physicalPath, physicalPathOf } from '../pi-session-project-paths'
import { REUSE_PARSED_PI_FILE } from './constants'
import { piFileCwd } from './pi-file-header-cwd'
import { assertNoPiSessionFileToReplace, warnIfTranscriptLost } from './missing-session-file'
import { piEntryNodeIds } from './pi-entry-node-ids'
import { newPiSessionDirectory, startRecordedPiSessionFile } from './recorded-session-file'
import { onlyUsageAppendedAfter } from './usage-only-appends'
import { existingPiSessionFile, findExistingPiSessionFile } from './pi-session-file-search'

export {
  findExistingPiSessionFile,
  findPiSessionFiles,
  piSessionDirectoryFor,
  piSessionIdOfFile,
  piSessionSearchDirectories,
} from './pi-session-file-search'

/**
 * The opened checkout for a session.
 *
 * Distinct from {@link resolveSessionWorkingPath}: this is the repository the user opened,
 * never a Session worktree. Worktree birth needs it specifically, because it creates the
 * worktree *from* the primary checkout.
 */
export function requireSessionProjectPath(session: SessionDetail) {
  const projectPath = session.projectPath
  if (!projectPath) {
    throw new Error('No project path set on the session - cannot run Pi agent')
  }
  return projectPath
}

/**
 * Where a Session's agent is rooted: the opened checkout, or a Chat's own folder, which belongs
 * to no project (ADR 0076). Project resources and settings are read from here.
 */
export function sessionRootPath(session: SessionDetail) {
  return session.projectPath === null && session.chatFolderPath
    ? session.chatFolderPath
    : requireSessionProjectPath(session)
}

/**
 * Where a local-mode Session's agent works: the folder its Pi session runs in when that is inside
 * the opened checkout, otherwise the checkout. For a Pi session discovered from the `pi` CLI that
 * is the folder the CLI ran in, so it continues there as `pi --resume` would (ADR 0051); a fork
 * or copy of it records the same folder in its own file's header. A folder that is gone or outside
 * the project falls back to the checkout.
 */
export function resolveLocalWorkingPath(session: SessionDetail, projectPath: string) {
  return runPlatformEffect(localWorkingPath(session, projectPath))
}

function localWorkingPath(session: SessionDetail, projectPath: string) {
  return Effect.gen(function* () {
    const cwd = session.piSessionCwd ?? (yield* piFileCwd(session.piSessionFile))
    if (!cwd) return projectPath
    // Pi records the physical folder, so a project opened through a link is matched by both.
    const [inside, there] = yield* Effect.all(
      [isInsideProjectLocation(cwd, projectPath), folderExists(cwd)],
      { concurrency: 'unbounded' },
    )
    if (!inside || !there) return projectPath
    const path = yield* Path.Path
    return path.resolve(cwd)
  })
}

/**
 * Whether the folder {@link resolveSessionWorkingPath} names for this Session is gone: its Chat
 * folder, or the worktree it recorded. A read there cannot succeed until the Session is recreated
 * or switched, so a read that only shows something answers "unknown" instead of refusing.
 */
export function sessionWorkingFolderMissing(session: SessionDetail) {
  return runPlatformEffect(
    Effect.gen(function* () {
      if (session.projectPath === null && session.chatFolderPath) {
        return !(yield* folderExists(session.chatFolderPath))
      }
      if (session.workspaceKind !== 'worktree') return false
      const worktreePath = session.worktreePath?.trim()
      return worktreePath ? !(yield* folderExists(worktreePath)) : false
    }),
  )
}

/**
 * The working tree a Pi agent for this session must run in.
 *
 * Worktree-mode sessions run in their dedicated Session worktree (ADR 0010); local-mode
 * sessions run in the opened checkout unchanged.
 *
 * A recorded worktree that no longer exists throws rather than falling back to the opened
 * checkout. The fallback was silent, and its effect was to hand the agent the user's own
 * checkout as its working directory — the isolation worktree mode exists to provide,
 * removed without anything in the UI saying so. Worktree birth refuses for the same
 * reason, and the composer blocks the send and offers to recreate or switch, so a user
 * who hits this has a way forward that does not involve guessing.
 */
export function resolveSessionWorkingPath(session: SessionDetail) {
  return runPlatformEffect(sessionWorkingPath(session))
}

function sessionWorkingPath(session: SessionDetail) {
  return Effect.gen(function* () {
    const chatFolderPath = session.projectPath === null ? session.chatFolderPath : undefined
    if (chatFolderPath) {
      if (yield* folderExists(chatFolderPath)) return chatFolderPath
      return yield* Effect.fail(new Error(`The Chat folder ${chatFolderPath} is missing.`))
    }
    const projectPath = requireSessionProjectPath(session)
    if (session.workspaceKind !== 'worktree') return yield* localWorkingPath(session, projectPath)

    const worktreePath = session.worktreePath?.trim()
    if (!worktreePath) return projectPath
    if (yield* folderExists(worktreePath)) return worktreePath

    return yield* Effect.fail(new Error(SESSION_WORKTREE_MISSING_MESSAGE))
  })
}

/**
 * Moves a reopened Pi session to the conversation position the projection selected.
 *
 * Pi opens a session file at its last entry and keeps later tree navigation in memory only. A
 * branch switch or a retry from an earlier message is a separate Pi operation from the run that
 * follows it, so without this the run would continue whichever branch was written last: the
 * message lands on another branch than the one the user is looking at, and the model answers
 * from that other branch's context. See `SessionResumePosition` for the freshness rule.
 */
function resumeSelectedPosition(sessionManager: SessionManager, session: SessionDetail) {
  const position = session.resumePosition
  if (!position) return
  // Only warming refreshes may have been appended since the projection, or it is stale.
  if (!onlyUsageAppendedAfter(sessionManager.getEntries(), position.piEntryCount)) return
  const entryId = piEntryNodeIds(session).toEntryId(String(position.nodeId))
  if (!sessionManager.getEntry(entryId)) return
  if (leafContinuesThrough(sessionManager, entryId)) return
  sessionManager.branch(entryId)
}

/**
 * Whether the leaf is the selected entry, or follows it through warming refreshes only. Pi then
 * chains the next message onto the refreshes; branching back to the entry would leave them as a
 * sibling branch.
 */
function leafContinuesThrough(sessionManager: SessionManager, entryId: string) {
  let current = sessionManager.getLeafId()
  while (current) {
    if (current === entryId) return true
    const entry = sessionManager.getEntry(current)
    if (entry?.type !== 'usage') return false
    current = entry.parentId
  }
  return false
}

/**
 * Only a Run's manager starts the Session's Pi file; any other operation (`forRun: false`) on a
 * Session without one gets a manager that does not persist, never a file `pi --resume` lists.
 */
export function createSessionManagerForSession(
  session: SessionDetail,
  projectPath: string,
  options: { readonly forRun?: boolean } = {},
) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const existingFile = yield* existingPiSessionFile(session, projectPath)
      if (existingFile) return openSessionManager(session, existingFile, projectPath)

      yield* assertNoPiSessionFileToReplace(session)
      const physicalProjectPath = yield* physicalPathOf(projectPath)
      if (options.forRun === false) {
        return SessionManager.inMemory(
          physicalProjectPath,
          session.piSessionId ? { id: session.piSessionId } : undefined,
        )
      }
      warnIfTranscriptLost(session)
      const started = yield* startRecordedPiSessionFile(session, physicalProjectPath)
      if (started) return openSessionManager(session, started, projectPath)
      // Headed and filed under the physical folder, as `pi` run there would be.
      const fresh = SessionManager.create(
        physicalProjectPath,
        newPiSessionDirectory(session, projectPath),
      )
      if (session.piSessionId) {
        fresh.newSession({ id: session.piSessionId })
      }
      return fresh
    }),
  )
}

function openSessionManager(session: SessionDetail, file: string, projectPath: string) {
  const sessionManager = measureSyncSpan('pi:open-session', () =>
    SessionManager.open(file, undefined, projectPath, REUSE_PARSED_PI_FILE),
  )
  resumeSelectedPosition(sessionManager, session)
  return sessionManager
}

/**
 * A session manager for reading the Session's Pi file without writing it: a manager that does
 * not persist, pointed at the file. Opening the file for a Run migrates an older format in place
 * and records the thinking level, which would change a discovered session's file, and what
 * `pi --resume` continues with, just because OpenWaggle showed it (ADR 0051). Pi writes nothing
 * for a manager that does not persist, and extensions still see the file, as `getSessionFile()`
 * and a fork's `previousSessionFile`. A missing file (a Session never run, or one whose file was
 * deleted) gets an empty manager that does not persist either, under the Session's Pi session id:
 * only a Run starts the recorded file, and a read must not leave one with nothing but settings,
 * which `pi --resume` would list.
 */
export async function createReadOnlySessionManagerForSession(
  session: SessionDetail,
  projectPath: string,
) {
  const file = await findExistingPiSessionFile(session, projectPath)
  if (!file) {
    return SessionManager.inMemory(
      await physicalPath(projectPath),
      session.piSessionId ? { id: session.piSessionId } : undefined,
    )
  }
  // Pi reads the file when the manager is pointed at it; with persistence off it writes nothing,
  // not even the migration of an older format.
  const sessionManager = SessionManager.inMemory(projectPath)
  measureSyncSpan('pi:open-session', () =>
    sessionManager.setSessionFile(file, REUSE_PARSED_PI_FILE),
  )
  resumeSelectedPosition(sessionManager, session)
  return sessionManager
}
