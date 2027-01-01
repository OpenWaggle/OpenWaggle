import { safeDecodeUnknown } from '@shared/schema'
import { projectIconRequestSchema, projectIconSchema } from '@shared/schemas/project-icon'
import * as Effect from 'effect/Effect'
import { resolveProjectIcon } from '../application/project-icon-service'
import { typedHandle } from './typed-ipc'

function decodeProjectPath(value: unknown) {
  const decoded = safeDecodeUnknown(projectIconRequestSchema, value)
  return decoded.success
    ? Effect.succeed(decoded.data)
    : Effect.fail(new Error(decoded.issues.join('; ')))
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
