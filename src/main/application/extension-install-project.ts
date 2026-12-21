import * as Effect from 'effect/Effect'
import { userProjectPaths } from '../adapters/workspace-project-authorization'
import { SettingsService } from '../services/settings-service'
import { isPathInside } from '../utils/paths'
import { validateProjectPath, validateRequiredProjectPath } from '../utils/project-path-validation'

/**
 * The project a project-scope install, update, list or removal acts on (issue #671):
 * `openwaggle extensions --project` sends the folder it runs in, which may be a subfolder of a
 * project. The extension goes into the root of the project open in OpenWaggle that contains the
 * folder, the innermost one when projects nest. A folder in no open project is refused, because
 * OpenWaggle would never load an extension put there.
 */
export function resolveExtensionInstallProject(folder: string) {
  return Effect.gen(function* () {
    const directory = yield* validateRequiredProjectPath(folder)
    const settings = yield* (yield* SettingsService).get()
    const roots = yield* Effect.forEach(
      userProjectPaths(settings),
      (projectPath) =>
        // A project folder that is gone or unreadable contains nothing.
        validateProjectPath(projectPath).pipe(Effect.orElseSucceed(() => undefined)),
      { concurrency: 'unbounded' },
    )
    const containing = roots
      .filter((root): root is string => root !== undefined && isPathInside(root, directory))
      .sort((left, right) => right.length - left.length)
    const [projectRoot] = containing
    if (projectRoot === undefined) {
      return yield* Effect.fail(
        new Error(
          `${directory} is not inside a project open in OpenWaggle. Open its project in OpenWaggle first, or run the command again from inside one.`,
        ),
      )
    }
    return projectRoot
  })
}
