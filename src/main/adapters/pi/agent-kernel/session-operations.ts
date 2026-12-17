import type { AgentSession, ContextUsage, SessionManager } from '@earendil-works/pi-coding-agent'
import { asCompactionRefusal, nothingToCompactError } from '@shared/domain/compaction-refusals'
import type { SessionUsageSummary } from '@shared/types/context-usage'
import type { SessionDetail } from '@shared/types/session'
import {
  AgentKernelMissingEntryError,
  type AgentKernelSessionInput,
  type CompactAgentKernelSessionInput,
  type ForkAgentKernelSessionInput,
  type NavigateAgentKernelSessionInput,
} from '../../../ports/agent-kernel-service'
import { runPlatformEffect } from '../../../platform/platform-services'
import {
  disposeOpenWagglePiSession,
  withOpenWagglePiSessionLifecycleContext,
} from '../pi-session-lifecycle'
import { projectWrittenFork, type WrittenFork, writeForkBeforeItStarts } from './fork-files'
import {
  hasProjectedEntries,
  missingPiSessionFileError,
  type PiSessionFileAction,
} from './missing-session-file'
import { piEntryNodeIds } from './pi-entry-node-ids'
import { piExtensionCommands } from './pi-extension-commands'
import { idleCacheWarming } from './pi-idle-cache-warming'
import { piResponseUsageInput } from './pi-response-usage'
import { unsearchablePiSessionFolder } from './pi-session-search'
import { summarizePiSessionUsage } from './pi-session-usage'
import { withRunExtensionCommands } from './run-extension-commands'
import type { PiRuntimeExtensionIsolationInput } from './runtime-extension-isolation'
import { createSessionListener } from './session-listener'
import {
  createReadOnlySessionManagerForSession,
  findExistingPiSessionFile,
  resolveSessionWorkingPath,
  sessionWorkingFolderMissing,
} from './session-manager'
import { projectPiSessionSnapshot } from './session-projection'
import { createPiSessionRuntime, withPiSession, withReadOnlyPiSession } from './session-runtime'
import { piSessionFileField } from './pi-session-file-field'

function toContextUsageSnapshot(usage: ContextUsage | undefined, session: SessionUsageSummary) {
  if (!usage) {
    return null
  }

  return {
    tokens: usage.tokens,
    contextWindow: usage.contextWindow,
    percent: usage.percent,
    ...(session.models.length > 0 ? { session } : {}),
  }
}

/**
 * Reads use the Session's warming session while it has one. Otherwise they read an in-memory
 * copy of the Pi file, so looking at a Session never writes its file (ADR 0051).
 */
async function readPiSession<T>(
  input: AgentKernelSessionInput & PiRuntimeExtensionIsolationInput,
  read: (session: AgentSession) => T,
) {
  const warming = await idleCacheWarming.borrow(input.session.id)
  if (warming && warming.sessionFile === input.session.piSessionFile) return read(warming)
  return withReadOnlyPiSession(input, read)
}

export async function getPiContextUsage(
  input: AgentKernelSessionInput & PiRuntimeExtensionIsolationInput,
) {
  // Unknown, as for a model it cannot run: opening a Session whose worktree was removed outside
  // OpenWaggle refused each read, and the window logged every refusal (QA round 20).
  if (await sessionWorkingFolderMissing(input.session)) return null
  return readPiSession(input, (session) =>
    toContextUsageSnapshot(session.getContextUsage(), summarizePiSessionUsage(session)),
  )
}

/**
 * The commands the Session's Pi extensions register, which the slash menu lists. A Session whose
 * folder is gone loads no extensions there, so only a Run's own commands remain (QA round 21).
 */
export async function getPiExtensionCommands(
  input: AgentKernelSessionInput & PiRuntimeExtensionIsolationInput,
) {
  const loaded = (await sessionWorkingFolderMissing(input.session))
    ? []
    : await readPiSession(input, piExtensionCommands)
  return withRunExtensionCommands(input.session.id, loaded)
}

/**
 * Projects the Session's Pi file as it is. It reads the warming session while there is one;
 * otherwise only a session manager over the file's entries, with no agent session: creating one
 * records a thinking level change when the branch has none, which the file does not hold.
 */
export async function getPiSessionSnapshot(
  input: AgentKernelSessionInput & PiRuntimeExtensionIsolationInput,
) {
  const nodeIds = piEntryNodeIds(input.session)
  const warming = await idleCacheWarming.borrow(input.session.id)
  if (warming && warming.sessionFile === input.session.piSessionFile) {
    return {
      piSessionId: warming.sessionId,
      ...piSessionFileField(warming.sessionFile),
      sessionSnapshot: projectPiSessionSnapshot(warming, nodeIds),
    }
  }
  const sessionManager = await createReadOnlySessionManagerForSession(
    input.session,
    await resolveSessionWorkingPath(input.session),
  )
  // Without its file, the snapshot would be empty and replace the transcript the Session shows.
  if (!sessionManager.getSessionFile() && hasProjectedEntries(input.session)) {
    throw await piSessionFileRefusal(input.session)
  }
  return {
    piSessionId: sessionManager.getSessionId(),
    // An in-memory manager has no file of its own; it read the Session's.
    ...piSessionFileField(
      sessionManager.getSessionFile() ?? input.session.piSessionFile ?? undefined,
    ),
    sessionSnapshot: projectPiSessionSnapshot({ sessionManager }, nodeIds),
  }
}
/** Why the Session's Pi file, not found, cannot be used, naming a folder a copy may be in. */
async function piSessionFileRefusal(session: SessionDetail, action?: PiSessionFileAction) {
  const unreadableFolder = await unsearchablePiSessionFolder(session)
  return runPlatformEffect(missingPiSessionFileError(session, action, unreadableFolder))
}

/**
 * Refuses an operation on a Session whose transcript has no Pi file to work on: without it, Pi
 * would compact an empty transcript, or find no branch to go to and cancel without a word.
 */
async function assertPiSessionFileFor(session: SessionDetail, action: PiSessionFileAction) {
  if (!hasProjectedEntries(session)) return
  if (await findExistingPiSessionFile(session, await resolveSessionWorkingPath(session))) return
  throw await piSessionFileRefusal(session, action)
}

export async function compactPiSession(
  input: CompactAgentKernelSessionInput & PiRuntimeExtensionIsolationInput,
) {
  // A Session never run holds nothing to compact, and Pi is not opened for it.
  if (!hasProjectedEntries(input.session)) throw nothingToCompactError()
  await assertPiSessionFileFor(input.session, 'compacting')
  return withPiSession(input, async (session) => {
    const unsubscribe = input.onEvent
      ? session.subscribe(
          createSessionListener(
            {
              model: input.model,
              sessionEntries: null,
              nodeIds: piEntryNodeIds(input.session),
              ...piResponseUsageInput(session),
              onEvent: input.onEvent,
            },
            globalThis.crypto.randomUUID(),
          ),
        )
      : undefined

    const abortListener = () => {
      session.abortCompaction()
    }
    input.signal?.addEventListener('abort', abortListener, { once: true })
    if (input.signal?.aborted) {
      session.abortCompaction()
    }

    try {
      const result = await session.compact(input.customInstructions).catch((error: unknown) => {
        throw asCompactionRefusal(error)
      })
      return {
        summary: result.summary,
        firstKeptEntryId: piEntryNodeIds(input.session).toNodeId(result.firstKeptEntryId),
        tokensBefore: result.tokensBefore,
        piSessionId: session.sessionId,
        ...piSessionFileField(session.sessionFile),
        sessionSnapshot: projectPiSessionSnapshot(session, piEntryNodeIds(input.session)),
      }
    } finally {
      input.signal?.removeEventListener('abort', abortListener)
      unsubscribe?.()
    }
  })
}

export async function navigatePiSessionTree(
  input: NavigateAgentKernelSessionInput & PiRuntimeExtensionIsolationInput,
) {
  const nodeIds = piEntryNodeIds(input.session)
  await assertPiSessionFileFor(input.session, 'going to another branch in')
  return withPiSession(input, async (session) => {
    const targetEntryId = nodeIds.toEntryId(input.targetNodeId)
    try {
      const result = await session.navigateTree(targetEntryId, {
        summarize: input.summarize ?? false,
        ...(input.customInstructions === undefined
          ? {}
          : { customInstructions: input.customInstructions }),
      })
      return {
        piSessionId: session.sessionId,
        ...piSessionFileField(session.sessionFile),
        sessionSnapshot: projectPiSessionSnapshot(session, nodeIds),
        ...(result.editorText === undefined ? {} : { editorText: result.editorText }),
        cancelled: result.cancelled,
      }
    } catch (error) {
      if (error instanceof Error && error.message === `Entry ${targetEntryId} not found`) {
        throw new AgentKernelMissingEntryError(input.targetNodeId)
      }
      throw error
    }
  })
}

export async function forkPiSession(
  input: ForkAgentKernelSessionInput & PiRuntimeExtensionIsolationInput,
) {
  const sourceNodeIds = piEntryNodeIds(input.session)
  const targetEntryId = sourceNodeIds.toEntryId(input.targetNodeId)
  // The source is forked from a copy that does not persist: opening it as a Pi session would
  // record a thinking level in it and migrate an older format in place (ADR 0051). A warming
  // session ends first, so the copy holds everything it wrote.
  await idleCacheWarming.release(input.session.id)
  const copy = await createReadOnlySessionManagerForSession(
    input.session,
    await resolveSessionWorkingPath(input.session),
  )
  // The file the copy loaded, found by Pi session id when the recorded path is missing or stale.
  // Without one there is nothing to fork from: the file was deleted or its folder is missing.
  const sourceFile = copy.getSessionFile()
  // Named as the caller asked: a fork, or a clone.
  if (!sourceFile) {
    throw await piSessionFileRefusal(input.session, input.copy === 'clone' ? 'cloning' : 'forking')
  }
  let written: WrittenFork | undefined
  const runtime = await createPiSessionRuntime(input, {
    sessionManager: copy,
    beforeForkStarts: async (sessionManager: SessionManager) => {
      const fork = await writeForkBeforeItStarts(
        sessionManager,
        sourceFile,
        input.beforeWritingFork,
      )
      written = fork
      return fork.sessionManager
    },
  })
  let editorText: string | undefined
  try {
    const result = await withOpenWagglePiSessionLifecycleContext(runtime.session, () =>
      runtime.fork(targetEntryId, { position: input.position }),
    )
    if (result.cancelled) {
      return {
        cancelled: true,
        piSessionId: runtime.session.sessionId,
        piSessionFile: sourceFile,
        sessionSnapshot: projectPiSessionSnapshot(runtime.session, sourceNodeIds),
      }
    }
    editorText = result.selectedText
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'Invalid entry ID for forking' ||
        error.message === `Entry ${targetEntryId} not found`)
    ) {
      throw new AgentKernelMissingEntryError(input.targetNodeId)
    }
    throw error
  } finally {
    await disposeOpenWagglePiSession(runtime.session)
  }

  if (!written) throw new Error('Pi did not create the forked session.')
  return {
    cancelled: false,
    ...projectWrittenFork(
      written.sessionFile,
      written.sourceEntryIdByNodeId,
      runtime.cwd,
      sourceNodeIds,
    ),
    ...(editorText ? { editorText } : {}),
  }
}
