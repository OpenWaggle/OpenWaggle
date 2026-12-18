/**
 * Creates one directory component inside the directory this process was started in, after
 * checking that directory is the one the parent pinned (pinned-directory-creation.ts). The main
 * build emits it as `PINNED_DIRECTORY_CREATOR_FILE_NAME` (scripts/vite/main-worker-entries.ts); the
 * parent starts it by path with its job as data.
 *
 * Protocol: it writes `ready`, waits for one line on stdin (the parent's validation), then writes
 * `\nresult=<dev:ino>` of the directory it created or found.
 */
import fs from 'node:fs'
import { readChildScriptJob } from '../../child-script-job.ts'
import {
  isPinnedDirectoryCreatorJob,
  PINNED_PARENT_CHANGED_EXIT_CODE,
} from '../../utils/pinned-directory-creator-job.ts'

const UNSAFE_COMPONENT_EXIT_CODE = 74
const NOT_A_DIRECTORY_EXIT_CODE = 75
const CREATION_FAILED_EXIT_CODE = 76

const job = readChildScriptJob(isPinnedDirectoryCreatorJob)

function identity(stats: fs.Stats) {
  return `${String(stats.dev)}:${String(stats.ino)}`
}

function errorCode(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}

/** The component's directory entry, created when missing; undefined (with the exit code set) otherwise. */
function createdComponent(component: string, mode: number) {
  if (
    component === '.' ||
    component === '..' ||
    component.includes('/') ||
    component.includes('\\')
  ) {
    process.exitCode = UNSAFE_COMPONENT_EXIT_CODE
    return undefined
  }
  try {
    const entry = fs.lstatSync(component)
    if (!entry.isDirectory() || entry.isSymbolicLink()) {
      process.exitCode = NOT_A_DIRECTORY_EXIT_CODE
      return undefined
    }
    return entry
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
    fs.mkdirSync(component, { mode })
    return fs.lstatSync(component)
  }
}

if (identity(fs.statSync('.')) !== job.expectedDirectory) {
  process.exit(PINNED_PARENT_CHANGED_EXIT_CODE)
}
process.stdout.write('ready')
process.stdin.once('data', () => {
  try {
    const entry = createdComponent(job.component, job.mode)
    if (entry !== undefined) process.stdout.write(`\nresult=${identity(entry)}`)
  } catch (error) {
    process.stderr.write(error instanceof Error ? error.message : String(error))
    process.exitCode = CREATION_FAILED_EXIT_CODE
  }
})
process.stdin.resume()
