import { safeDecodeUnknown } from '@shared/schema'
import { projectIconRequestSchema, projectIconSchema } from '@shared/schemas/project-icon'
import * as Effect from 'effect/Effect'
import { resolveProjectIcon } from '../application/project-icon-service'
import { platformPath } from '../platform/platform-services'
import { typedHandle } from './typed-ipc'

/**
 * A project path is absolute: a relative one would resolve against the process's working
 * directory, which is no project at all.
 */
function decodeProjectPath(value: unknown) {
  const decoded = safeDecodeUnknown(projectIconRequestSchema, value)
  if (!decoded.success) return Effect.fail(new Error(decoded.issues.join('; ')))
  return platformPath().isAbsolute(decoded.data)
    ? Effect.succeed(decoded.data)
    : Effect.fail(new Error('A project icon needs an absolute project path.'))
}

/** The icon lookup runs in the desktop process: it reads project files and the network only. */
export function registerProjectIconHandlers() {
  typedHandle('project-icon:get', (_event, projectPath: unknown) =>
    Effect.gen(function* () {
      const icon = yield* resolveProjectIcon(yield* decodeProjectPath(projectPath))
      const checked = safeDecodeUnknown(projectIconSchema, icon)
      return checked.success ? checked.data : ({ kind: 'none' } as const)
    }),
  )
}
