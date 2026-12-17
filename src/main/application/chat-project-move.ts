import type { SessionHostRefusalCode } from '@shared/domain/session-host-refusals'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import {
  ChatProjectMoveRepository,
  type ChatProjectMoveRefusalCode,
} from '../ports/chat-project-move-repository'
import { SettingsService } from '../services/settings-service'
import { validateProjectPath } from '../utils/project-path-validation'
import { platformPath } from '../platform/platform-services'

/** A refused move, with the Session Host refusal code its error frame carries (ADR 0063). */
export class ChatProjectMoveRefusedError extends Data.TaggedError('ChatProjectMoveRefusedError')<{
  readonly code: SessionHostRefusalCode
  readonly message: string
}> {}

const REFUSAL_MESSAGES = {
  session_not_found: 'That Session was not found.',
  session_not_idle: 'This chat is running. Move it to a project once it has finished.',
  session_not_a_chat:
    'Only a chat moves to a project, and this Session is already in one. A Session never moves back to Chats.',
  chat_worker_not_movable:
    "This Session is a Worker of a chat and stays in the chat's folder. Move its chat instead.",
} satisfies Record<ChatProjectMoveRefusalCode, string>

function refused(code: SessionHostRefusalCode, message: string) {
  return Effect.fail(new ChatProjectMoveRefusedError({ code, message }))
}

/**
 * A project OpenWaggle knows: one with a Session or a Workspace, or one the person opened, and
 * whose folder is still there. The path is kept as the person opened it, as the catalog stores it.
 */
function knownProjectPath(projectPath: string) {
  const path = platformPath()
  return Effect.gen(function* () {
    const normalized = path.resolve(projectPath.trim())
    const repository = yield* ChatProjectMoveRepository
    const settings = yield* (yield* SettingsService).get()
    const known =
      settings.recentProjects.includes(normalized) ||
      (yield* repository.projectHasSessions(normalized))
    const folder = yield* validateProjectPath(normalized).pipe(
      Effect.catch(() => Effect.succeed(undefined)),
    )
    return known && folder !== undefined ? normalized : undefined
  })
}

/**
 * Moves a Chat to a project the person picked (ADR 0076): the same Session, from its next message
 * in the project's opened checkout. Only an idle Chat that owns its Chat folder moves, once.
 */
export function moveChatToProject(input: {
  readonly sessionId: string
  readonly projectPath: string
}) {
  return Effect.gen(function* () {
    const projectPath = yield* knownProjectPath(input.projectPath)
    if (!projectPath) {
      return yield* refused(
        'project_not_found',
        `${input.projectPath} is not a project in OpenWaggle. Open it as a project first.`,
      )
    }
    const outcome = yield* (yield* ChatProjectMoveRepository).move({
      sessionId: input.sessionId,
      projectPath,
      now: Date.now(),
    })
    if (outcome.status === 'refused') {
      return yield* refused(outcome.code, REFUSAL_MESSAGES[outcome.code])
    }
    return { projectPath }
  })
}
