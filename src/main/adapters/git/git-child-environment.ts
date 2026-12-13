import { getEnvWithOverrides } from '../../env'

/**
 * What Git sets in the environment of a hook, or of a command it runs for another repository, and
 * a process started from there inherits. Each belongs to the one Git command that set it, and none
 * to a command this app runs later in a folder of its own choosing:
 *
 * - the repository, index, work tree and object store that command was bound to, whatever folder
 *   it ran in (Git's own list of these is `git rev-parse --local-env-vars`), and the quarantine
 *   of a push being received, inside which no ref can be written;
 * - the tree its attributes were read from, the `-c` settings it was given, the folder it was
 *   started in and the name it gave its reflog entries;
 * - the dates of the commit it was making. A malformed one stops every commit.
 *
 * Also left out, though a person sets them and no Git command does: the four variables that
 * change how every path given to Git is read (GIT_LITERAL_PATHSPECS, GIT_GLOB_PATHSPECS,
 * GIT_NOGLOB_PATHSPECS, GIT_ICASE_PATHSPECS). This app writes its own paths, with ":/" for the
 * whole tree and ":(exclude,literal)" for a folder to leave out, and under the first of the four
 * those are file names: a Turn's diff was empty, and Stage all and Revert all acted on nothing.
 * A command that needs one sets it itself.
 *
 * Kept, because a person sets them for all their Git commands: the author and committer names and
 * emails, GIT_CONFIG_COUNT with its keys and values, GIT_CONFIG_GLOBAL and GIT_CONFIG_SYSTEM,
 * GIT_EXEC_PATH (a relocated Git needs it), the editors and GIT_SSH_COMMAND.
 */
export const INHERITED_GIT_COMMAND_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_QUARANTINE_PATH',
  'GIT_GRAFT_FILE',
  'GIT_SHALLOW_FILE',
  'GIT_REPLACE_REF_BASE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_NAMESPACE',
  'GIT_ATTR_SOURCE',
  'GIT_CONFIG_PARAMETERS',
  'GIT_PREFIX',
  'GIT_INTERNAL_SUPER_PREFIX',
  'GIT_REFLOG_ACTION',
  'GIT_PUSH_OPTION_COUNT',
  'GIT_AUTHOR_DATE',
  'GIT_COMMITTER_DATE',
  'GIT_LITERAL_PATHSPECS',
  'GIT_GLOB_PATHSPECS',
  'GIT_NOGLOB_PATHSPECS',
  'GIT_ICASE_PATHSPECS',
] as const

/**
 * Git's switch for a background reader (`git --no-optional-locks`): with it at 0 a command skips
 * the sub-operations that take a lock only to save work later. In Git 2.56 only `git status`
 * reads it: status refreshes the index in memory, then took index.lock and wrote the index back.
 * The app polls status, so a person's `git add` failed on index.lock while a poll held it, or was
 * undone when a poll that had read the index before the add wrote its copy after. A command's own
 * locks (add, commit, update-index, read-tree, checkout-index, worktree add) never read it, and
 * status's answer is the same, so every child runs with it. A call that wants the refresh written
 * gives `GIT_OPTIONAL_LOCKS: '1'` in its overrides.
 */
const WITHOUT_OPTIONAL_LOCKS = { GIT_OPTIONAL_LOCKS: '0' } as const

/**
 * The environment of a child Git command, so the folder it runs in decides its repository: the
 * current one without {@link INHERITED_GIT_COMMAND_VARIABLES}, without optional locks
 * ({@link WITHOUT_OPTIONAL_LOCKS}, whatever the person set), plus `overrides`.
 *
 * A variable that is set to nothing is left out like any other. Git reads it as set: an empty
 * GIT_DIR is a repository with no name, which stops every command, and an empty GIT_INDEX_FILE
 * is an index that is not there, so every tracked file reads as deleted.
 */
export function gitChildEnvironment(overrides?: Readonly<Record<string, string>>) {
  const environment: Record<string, string | undefined> = getEnvWithOverrides({})
  for (const name of INHERITED_GIT_COMMAND_VARIABLES) delete environment[name]
  return { ...environment, ...WITHOUT_OPTIONAL_LOCKS, ...overrides }
}
