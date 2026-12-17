/**
 * Writes the bundled sample project under OpenWaggle's data folder. A file that already exists
 * is never overwritten, so the agent's or the person's changes to a sample opened before survive
 * opening it again; a deleted file comes back.
 */
import { SAMPLE_PROJECT_FOLDER_NAME, SAMPLE_PROJECTS_DIRECTORY } from '@shared/constants/first-run'
import * as Effect from 'effect/Effect'
import { isAlreadyExists, withFileSystem } from '../../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { realPathAsStored } from '../filesystem/real-path-as-stored'
import { SAMPLE_PROJECT_FILES } from './sample-project-files'

export function sampleProjectPath(userDataRoot: string) {
  return platformPath().join(userDataRoot, SAMPLE_PROJECTS_DIRECTORY, SAMPLE_PROJECT_FOLDER_NAME)
}

function writeNewFile(file: string, content: string) {
  return withFileSystem((fs) =>
    fs.makeDirectory(platformPath().dirname(file), { recursive: true }).pipe(
      Effect.andThen(fs.writeFileString(file, content, { flag: 'wx' })),
      Effect.catchIf(isAlreadyExists, () => Effect.void),
    ),
  )
}

export async function prepareSampleProject(userDataRoot: string) {
  const root = sampleProjectPath(userDataRoot)
  await Promise.all(
    Object.entries(SAMPLE_PROJECT_FILES).map(([relativePath, content]) =>
      writeNewFile(platformPath().join(root, relativePath), content),
    ),
  )
  // The path the Host records for the project: a data folder reached through a symlink (macOS's
  // /var is /private/var) would otherwise list the sample twice.
  return await runPlatformEffect(realPathAsStored(root))
}
