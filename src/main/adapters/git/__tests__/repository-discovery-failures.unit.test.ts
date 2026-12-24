import { describe, expect, it } from 'vitest'
import {
  MISSING_GIT_DIRECTORY,
  NOT_A_REPOSITORY,
  reachesNoRepository,
} from '../repository-discovery-failures'

// Git's stderr in the C locale, as the Git version named prints it (Git 2.53.0 and 2.56.1).
const NO_REPOSITORY = 'fatal: not a git repository (or any of the parent directories): .git\n'
const NO_REPOSITORY_TO_MOUNT_POINT =
  'fatal: not a git repository (or any parent up to mount point /work)\n' +
  'Stopping at filesystem boundary (GIT_DISCOVERY_ACROSS_FILESYSTEM not set).\n'
const MISSING_GIT_DIRECTORY_2_53 = 'fatal: not a git repository: /work/gone\n'
const MISSING_GIT_DIRECTORY_2_56 =
  'fatal: gitfile does not point to a valid repository: /work/app/.git\n'
const INVALID_GITFILE = 'fatal: invalid gitfile format: /work/app/.git\n'
const NO_PATH_IN_GITFILE = 'fatal: no path in gitfile: /work/app/.git\n'
/** A folder name that holds the words Git uses for no repository. */
const INVALID_GITFILE_IN_NAMED_FOLDER =
  'fatal: invalid gitfile format: /home/not a git repository/.git\n'
/** A hook's or a tool's line that quotes Git, not Git's own message. */
const QUOTED_IN_MID_LINE =
  'hook: fatal: not a git repository (or any of the parent directories): .git\n'
/** The other Git commands that say it, which none of the callers run. */
const OTHER_COMMANDS = ['fatal: Not a git repository\n', 'fatal: not a git repository\n']

describe('reachesNoRepository', () => {
  it.each([
    { case: 'no repository (Git 2.53 and 2.56)', stderr: NO_REPOSITORY },
    { case: 'no repository to a mount point', stderr: NO_REPOSITORY_TO_MOUNT_POINT },
    { case: 'a missing git directory (Git 2.53)', stderr: MISSING_GIT_DIRECTORY_2_53 },
    { case: 'a missing git directory (Git 2.56)', stderr: MISSING_GIT_DIRECTORY_2_56 },
    { case: 'a FIFO .git (Git 2.56)', stderr: "fatal: not a regular file: '/work/app/.git'\n" },
    { case: 'a looping .git (Git 2.56)', stderr: "fatal: error reading '/work/app/.git'\n" },
    { case: 'a CRLF line', stderr: "fatal: error reading '/work/app/.git'\r\n" },
    {
      case: 'a path with backslashes',
      stderr: "fatal: not a regular file: 'C:\\work\\app\\.git'\n",
    },
    {
      case: 'the matching line between others',
      stderr: "warning: first\nfatal: not a regular file: '/work/app/.git'\nhint: last\n",
    },
  ])('is true for $case', ({ stderr }) => {
    expect(reachesNoRepository(stderr)).toBe(true)
  })

  it.each([
    {
      case: 'a .git Git may not open',
      stderr: "fatal: error opening '/work/app/.git': Permission denied\n",
    },
    { case: 'a file that only ends in .git', stderr: "fatal: not a regular file: '/x/y.git'\n" },
    { case: 'a file inside .git', stderr: "fatal: error reading '/x/.git/config'\n" },
    { case: 'a .github entry', stderr: "fatal: not a regular file: '/x/.github'\n" },
    { case: '.git with no folder before it', stderr: "fatal: error reading '.git'\n" },
    { case: 'the message in mid-line', stderr: "prefix fatal: error reading '/x/.git'\n" },
    { case: 'text after the quoted path', stderr: "fatal: error reading '/x/.git' later\n" },
    { case: 'an invalid gitfile', stderr: INVALID_GITFILE },
    { case: 'a gitfile with no path', stderr: NO_PATH_IN_GITFILE },
    { case: 'a folder named like the message', stderr: INVALID_GITFILE_IN_NAMED_FOLDER },
    { case: "Git's message quoted in mid-line", stderr: QUOTED_IN_MID_LINE },
    ...OTHER_COMMANDS.map((stderr) => ({
      case: `another command's ${JSON.stringify(stderr)}`,
      stderr,
    })),
    // Git 2.56.1 in German translates `fatal: ` and not this message: only the C prefix is read.
    {
      case: 'a translated fatal prefix',
      stderr: 'Schwerwiegend: gitfile does not point to a valid repository: /work/app/.git\n',
    },
  ])('is false for $case', ({ stderr }) => {
    expect(reachesNoRepository(stderr)).toBe(false)
  })
})

describe('NOT_A_REPOSITORY', () => {
  it.each([NO_REPOSITORY, NO_REPOSITORY_TO_MOUNT_POINT])('matches %j', (stderr) => {
    expect(NOT_A_REPOSITORY.test(stderr)).toBe(true)
  })

  it.each([
    MISSING_GIT_DIRECTORY_2_53,
    MISSING_GIT_DIRECTORY_2_56,
    INVALID_GITFILE,
    QUOTED_IN_MID_LINE,
  ])('does not match %j', (stderr) => {
    expect(NOT_A_REPOSITORY.test(stderr)).toBe(false)
  })
})

describe('MISSING_GIT_DIRECTORY', () => {
  it.each([MISSING_GIT_DIRECTORY_2_53, MISSING_GIT_DIRECTORY_2_56])('matches %j', (stderr) => {
    expect(MISSING_GIT_DIRECTORY.test(stderr)).toBe(true)
  })

  it.each([
    NO_REPOSITORY,
    NO_REPOSITORY_TO_MOUNT_POINT,
    INVALID_GITFILE,
    NO_PATH_IN_GITFILE,
    `hook: ${MISSING_GIT_DIRECTORY_2_56}`,
  ])('does not match %j', (stderr) => {
    expect(MISSING_GIT_DIRECTORY.test(stderr)).toBe(false)
  })
})
