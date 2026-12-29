import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { realPathOf } from './platform-files'
import { worktreePathExists } from './worktree-add'
import { runWorktreeGit, throwIfGitAborted } from './worktree-git'

const STATUS_CODE_LENGTH = 2
const STATUS_PREFIX_LENGTH = 3
const FILTER_ATTR_RE = /\bfilter\s*=/iu

function topLevelSegment(relativePath: string) {
  const normalized = relativePath.replace(/^\/+/u, '').replaceAll('\\', '/')
  const slash = normalized.indexOf('/')
  return slash === -1 ? normalized : normalized.slice(0, slash)
}

function parseNullSeparatedTopLevels(stdout: string, skipStatusPrefix: boolean) {
  const names = new Set<string>()
  const entries = stdout.split('\0')
  let index = 0
  while (index < entries.length) {
    const entry = entries[index] ?? ''
    index += 1
    if (!entry) continue
    if (!skipStatusPrefix) {
      names.add(topLevelSegment(entry))
      continue
    }
    const status = entry.slice(0, STATUS_CODE_LENGTH)
    const filePath = entry.slice(STATUS_PREFIX_LENGTH)
    if (filePath) names.add(topLevelSegment(filePath))
    // Rename/copy entries carry a second NUL-delimited original path.
    if (status.includes('R') || status.includes('C')) {
      const orig = entries[index] ?? ''
      index += 1
      if (orig) names.add(topLevelSegment(orig))
    }
  }
  return names
}

function readRealPath(targetPath: string) {
  return realPathOf(targetPath).catch(() => platformPath().resolve(targetPath))
}

function readTextIfPresent(filePath: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.readFileString(filePath)).pipe(
      Effect.catch(() => Effect.succeed('')),
    ),
  )
}

async function isRepositoryRootCheckout(projectPath: string, signal?: AbortSignal) {
  const topRes = await runWorktreeGit(projectPath, ['rev-parse', '--show-toplevel'], signal)
  throwIfGitAborted(signal, topRes)
  const topLevel = topRes.code === 0 ? topRes.stdout.trim() : ''
  if (!topLevel) return false
  const [resolvedProject, resolvedTop] = await Promise.all([
    readRealPath(projectPath),
    readRealPath(topLevel),
  ])
  return resolvedProject === resolvedTop
}

/** Whether `projectPath` or `targetCommit` uses submodules or custom `.gitattributes` filters (e.g. LFS). */
export async function hasSubmodulesOrCustomFilters(
  projectPath: string,
  targetCommit: string,
  signal?: AbortSignal,
) {
  const [worktreeSubmodules, targetSubmodules, attrFilesRes, infoAttrsPathRes] = await Promise.all([
    worktreePathExists(projectPath, '.gitmodules'),
    runWorktreeGit(
      projectPath,
      ['ls-tree', '--name-only', '-z', targetCommit, '--', '.gitmodules'],
      signal,
    ),
    runWorktreeGit(
      projectPath,
      ['ls-files', '-z', '--', '.gitattributes', ':(glob)**/.gitattributes'],
      signal,
    ),
    runWorktreeGit(projectPath, ['rev-parse', '--git-path', 'info/attributes'], signal),
  ])
  throwIfGitAborted(signal, targetSubmodules)
  throwIfGitAborted(signal, attrFilesRes)
  throwIfGitAborted(signal, infoAttrsPathRes)
  if (
    worktreeSubmodules ||
    targetSubmodules.code !== 0 ||
    targetSubmodules.stdout.trim().length > 0 ||
    attrFilesRes.code !== 0
  ) {
    return true
  }
  const path = platformPath()
  const attrPaths = attrFilesRes.stdout
    .split('\0')
    .filter((entry) => entry.length > 0)
    .map((entry) => path.join(projectPath, entry))
  if (infoAttrsPathRes.code === 0 && infoAttrsPathRes.stdout.trim().length > 0) {
    attrPaths.push(path.resolve(projectPath, infoAttrsPathRes.stdout.trim()))
  }
  const contents = await Promise.all(attrPaths.map(readTextIfPresent))
  return contents.some((text) => FILTER_ATTR_RE.test(text))
}

/** Computes which tracked top-level entries can be safely APFS-cloned from `projectPath`. */
export async function collectCloneableTopLevelEntries(
  projectPath: string,
  targetCommit: string,
  signal?: AbortSignal,
) {
  if (!(await isRepositoryRootCheckout(projectPath, signal))) return null
  if (await hasSubmodulesOrCustomFilters(projectPath, targetCommit, signal)) return null
  const [headRes, treeRes, statusRes] = await Promise.all([
    runWorktreeGit(projectPath, ['rev-parse', '--verify', 'HEAD'], signal),
    runWorktreeGit(projectPath, ['ls-tree', '--name-only', '-z', 'HEAD'], signal),
    runWorktreeGit(
      projectPath,
      ['status', '--porcelain=v1', '-z', '--ignored=matching', '--untracked-files=normal'],
      signal,
    ),
  ])
  throwIfGitAborted(signal, headRes)
  throwIfGitAborted(signal, treeRes)
  throwIfGitAborted(signal, statusRes)
  if (headRes.code !== 0 || treeRes.code !== 0 || statusRes.code !== 0) return null
  const excluded = parseNullSeparatedTopLevels(statusRes.stdout, true)
  excluded.add('.git')
  let hasDiffChanges = false
  if (headRes.stdout.trim() !== targetCommit) {
    const diffRes = await runWorktreeGit(
      projectPath,
      ['diff', '--no-renames', '--name-only', '-z', 'HEAD', targetCommit],
      signal,
    )
    throwIfGitAborted(signal, diffRes)
    if (diffRes.code !== 0) return null
    const diffPaths = diffRes.stdout.split('\0').filter((entry) => entry.length > 0)
    // A target commit that adds or changes `.gitattributes` may introduce custom/LFS filters.
    if (
      diffPaths.some((entry) => entry === '.gitattributes' || entry.endsWith('/.gitattributes'))
    ) {
      return null
    }
    const changed = parseNullSeparatedTopLevels(diffRes.stdout, false)
    hasDiffChanges = changed.size > 0
    for (const entry of changed) excluded.add(entry)
  }
  const topLevel = treeRes.stdout.split('\0').filter((entry) => entry.length > 0)
  const cloneable = topLevel.filter((entry) => !excluded.has(entry))
  return cloneable.length > 0
    ? { cloneable, hasRemaining: cloneable.length < topLevel.length || hasDiffChanges }
    : null
}
