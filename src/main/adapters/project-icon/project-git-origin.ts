import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import {
  githubOwnerFromRemoteUrl,
  gitDirFromPointerFile,
  originUrlFromGitConfig,
} from '../../domain/project-icon/git-origin'
import { fileSizeBytes } from '../../platform/platform-file-errors'

const GIT_CONFIG_MAX_BYTES = 1024 * 1024
/** A worktree's `.git` file holds one `gitdir:` line. */
const GIT_POINTER_MAX_BYTES = 4096
const GIT_ENTRY = '.git'
const GIT_CONFIG_FILE = 'config'
const GIT_COMMON_DIR_FILE = 'commondir'

/**
 * The folder that holds a project's Git config: `.git` itself, or for a linked worktree the main
 * repository's folder, which the worktree's `.git` file points to through `commondir`.
 */
function gitConfigFolder(projectPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const entry = path.join(projectPath, GIT_ENTRY)
    const info = yield* fs.stat(entry)
    if (info.type === 'Directory') return entry
    if (info.type !== 'File' || fileSizeBytes(info) > GIT_POINTER_MAX_BYTES) return null
    const pointer = gitDirFromPointerFile(yield* fs.readFileString(entry))
    if (pointer === null) return null
    const gitDir = path.resolve(projectPath, pointer)
    const common = yield* fs
      .readFileString(path.join(gitDir, GIT_COMMON_DIR_FILE))
      .pipe(Effect.orElseSucceed(() => null))
    return common === null ? gitDir : path.resolve(gitDir, common.trim())
  })
}

/**
 * The owner of the repository the project's `origin` remote names, when that is on github.com.
 * It reads `.git/config` directly, so it starts no Git process and ignores `insteadOf` rewrites.
 */
export function readProjectGitHubOwner(projectPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const folder = yield* gitConfigFolder(projectPath)
    if (folder === null) return null
    const configPath = path.join(folder, GIT_CONFIG_FILE)
    const info = yield* fs.stat(configPath)
    if (fileSizeBytes(info) > GIT_CONFIG_MAX_BYTES) return null
    const remoteUrl = originUrlFromGitConfig(yield* fs.readFileString(configPath))
    return remoteUrl === null ? null : githubOwnerFromRemoteUrl(remoteUrl)
  }).pipe(Effect.orElseSucceed(() => null))
}
