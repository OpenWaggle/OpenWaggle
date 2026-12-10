import { getEnvWithOverrides, readEnvironmentVariables } from '../../env'

/**
 * Git's variables that bind a command to a repository, an index or a work tree, whatever folder it
 * runs in. Git sets them for its hooks, so a process started from a hook inherits them.
 */
const GIT_REPOSITORY_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
] as const

/**
 * The environment of a child Git command, so the folder it runs in decides its repository: the
 * current one without {@link GIT_REPOSITORY_VARIABLES}, plus `overrides`. Undefined when the child
 * can inherit the current environment as it is.
 */
export function gitChildEnvironment(overrides?: Readonly<Record<string, string>>) {
  const inherited = readEnvironmentVariables(GIT_REPOSITORY_VARIABLES)
  if (!overrides && Object.keys(inherited).length === 0) return undefined
  const environment: Record<string, string | undefined> = getEnvWithOverrides({})
  for (const name of GIT_REPOSITORY_VARIABLES) delete environment[name]
  return { ...environment, ...overrides }
}
