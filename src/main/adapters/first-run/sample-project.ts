/**
 * Writes the bundled sample project under OpenWaggle's data folder. A file that already exists
 * is never overwritten, so the agent's or the person's changes to a sample opened before survive
 * opening it again; a deleted file comes back.
 */
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SAMPLE_PROJECT_FOLDER_NAME, SAMPLE_PROJECTS_DIRECTORY } from '@shared/constants/first-run'
import { SAMPLE_PROJECT_FILES } from './sample-project-files'

export function sampleProjectPath(userDataRoot: string) {
  return path.join(userDataRoot, SAMPLE_PROJECTS_DIRECTORY, SAMPLE_PROJECT_FOLDER_NAME)
}

function isAlreadyThere(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST'
}

async function writeNewFile(file: string, content: string) {
  await mkdir(path.dirname(file), { recursive: true })
  try {
    await writeFile(file, content, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    if (!isAlreadyThere(error)) throw error
  }
}

export async function prepareSampleProject(userDataRoot: string) {
  const root = sampleProjectPath(userDataRoot)
  await Promise.all(
    Object.entries(SAMPLE_PROJECT_FILES).map(([relativePath, content]) =>
      writeNewFile(path.join(root, relativePath), content),
    ),
  )
  // The path the Host records for the project: a data folder reached through a symlink (macOS's
  // /var is /private/var) would otherwise list the sample twice.
  return await realpath(root)
}
