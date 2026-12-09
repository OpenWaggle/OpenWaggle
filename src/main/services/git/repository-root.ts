import { runGit } from '../../adapters/git/run-git'

/**
 * The repository root that a whole-repository mutation will actually affect.
 *
 * Revert all is deliberately re-based onto the root and uses whole-repository pathspecs, so when
 * the user opened a subdirectory (normal in a monorepo) it discards tracked changes and deletes
 * untracked files they never had in view. The confirmation has to be able to say that.
 */
export async function resolveRepositoryRoot(projectPath: string) {
  const result = await runGit(projectPath, ['rev-parse', '--show-toplevel'])
  if (result.code !== 0) return null
  const root = result.stdout.replace(/\r?\n$/, '').trim()
  return root.length > 0 ? root : null
}

/**
 * Whether the repository's effective `status.showUntrackedFiles` is `no`: then untracked files are
 * not part of what OpenWaggle shows or acts on there (the Changes tree, Status, Stage all, Revert
 * all), and nothing walks them. Read through Git, so includes, the worktree config, the global
 * config and every value Git takes as `no` (`false`, `off`, `0`, empty) follow Git's own rules:
 * `--type=bool` prints `false` exactly for those, and fails on `normal` and `all`.
 */
export async function untrackedFilesHidden(projectPath: string) {
  const setting = await runGit(projectPath, [
    'config',
    '--type=bool',
    '--get',
    'status.showUntrackedFiles',
  ])
  return setting.code === 0 && setting.stdout.trim() === 'false'
}
