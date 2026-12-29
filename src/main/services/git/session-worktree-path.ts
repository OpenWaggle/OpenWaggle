import { homeDirectory } from '../../adapters/platform/platform-info'
import { platformPath } from '../../platform/platform-services'

const HOME_PREFIX_LENGTH = 2
const ABSOLUTE_OR_HOME_PATH_RE = /^(?:~(?:[/\\].*)?|\/|[a-zA-Z]:[/\\]|\\\\)/u

let activeConfiguredWorktreesRoot: string | null = null

/** Records the latest configured `worktreesDirectory` setting for sync/helper lookups. */
export function setActiveConfiguredWorktreesRoot(root: string | null) {
  activeConfiguredWorktreesRoot = root
}

function expandHomePrefix(value: string, home: string) {
  if (value === '~') return home
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return platformPath().join(home, value.slice(HOME_PREFIX_LENGTH))
  }
  return value
}

/**
 * The folder OpenWaggle creates new managed worktrees under: the user's configured
 * `worktreesDirectory` when set to an absolute or `~`-rooted path, otherwise `~/.openwaggle/worktrees`.
 */
export function managedWorktreeRoot(home = homeDirectory(), configuredRoot?: string | null) {
  const effective = configuredRoot === undefined ? activeConfiguredWorktreesRoot : configuredRoot
  const custom = effective?.trim()
  if (custom && ABSOLUTE_OR_HOME_PATH_RE.test(custom)) {
    return platformPath().resolve(expandHomePrefix(custom, home))
  }
  return platformPath().join(home, '.openwaggle', 'worktrees')
}

/** All roots that may hold managed worktrees (always includes default plus any configured folder). */
export function managedWorktreeRoots(home = homeDirectory(), configuredRoot?: string | null) {
  const defaultRoot = managedWorktreeRoot(home, null)
  const activeRoot = managedWorktreeRoot(home, configuredRoot)
  return activeRoot === defaultRoot ? [defaultRoot] : [activeRoot, defaultRoot]
}

/** Stable managed-worktree path keyed by Workspace identity (or a deterministic folder slug). */
export function resolveWorkspaceWorktreePath(
  primaryPath: string,
  workspaceId: string,
  options: { readonly configuredRoot?: string | null; readonly folderName?: string } = {},
) {
  const repoName = platformPath().basename(primaryPath.replace(/\/+$/, '')) || 'repo'
  const leaf = options.folderName?.trim() || workspaceId
  return platformPath().join(
    managedWorktreeRoot(homeDirectory(), options.configuredRoot),
    repoName,
    leaf,
  )
}
