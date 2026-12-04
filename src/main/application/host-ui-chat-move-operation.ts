import * as Effect from 'effect/Effect'
import { SessionProjectionRepository } from '../ports/session-projection-repository'
import { mutateLocalUiSession } from './host-ui-session-lifecycle-operations'
import {
  invalid,
  requireArgCount,
  requiredString,
  validateSessionId,
} from './host-ui-session-operation-validation'

const TWO_ARGUMENTS = 2

/**
 * `sessions:move-to-project`: `[sessionId, projectPath]`. The person moves a Chat to a project
 * from its row menu, and gets back the same Session, now in the project (ADR 0075). The Host
 * refuses a running Chat, a Worker, a Session already in a project and an unknown project.
 */
export function moveChatToProjectFromDesktop(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, TWO_ARGUMENTS)
    const sessionId = yield* validateSessionId(args[0])
    const projectPath = yield* requiredString(args[1], 'Project path')
    yield* mutateLocalUiSession({ operation: 'move-to-project', sessionId, projectPath })
    const moved = yield* (yield* SessionProjectionRepository).getOptional(sessionId)
    return moved ?? (yield* invalid('The moved Session projection is missing.'))
  })
}
