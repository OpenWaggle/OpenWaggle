import { DEFAULT_GIT_MAX_BUFFER } from '../../adapters/git/run-git'

export { DIFF_GIT_MAX_BUFFER } from '../../adapters/git/run-git'

/**
 * How many times porcelain's output a tracked numstat may print. Its `--raw` writes each path twice
 * with its modes and hashes, 2L + 39 bytes for a path of L bytes (7-digit hashes, pinned by
 * `--abbrev=7`, and one-digit counts), against porcelain's L + 4 under the default limit. Four times holds as many files as
 * porcelain for every path of 12 bytes or more (2L + 39 <= 4(L + 4)); OpenWaggle's own paths average
 * 62 bytes, 0.1% of them under 12. 2.5 times held only from 58 bytes up, twice the diff limit
 * (3.2 times) from 22.
 */
const NUMSTAT_OUTPUT_FACTOR = 4

/** The output a tracked numstat (`NUMSTAT_OPTIONS`, with `--raw`) may print: 20 MiB. */
export const NUMSTAT_GIT_MAX_BUFFER = NUMSTAT_OUTPUT_FACTOR * DEFAULT_GIT_MAX_BUFFER

/**
 * A numstat's options: `--raw` gives each path's modes, so a submodule's side counts no lines. Its
 * object names are Git's 7 digits whatever `core.abbrev` says (`no` wrote all 40), as the output's
 * limit counts on them (`NUMSTAT_GIT_MAX_BUFFER`); only the modes are read.
 */
export const NUMSTAT_OPTIONS = ['--raw', '--abbrev=7', '--numstat', '-z'] as const

export const DIFF_TOO_LARGE_MESSAGE =
  'This diff is too large to display. Commit or stage part of the change, or exclude generated files.'

export const GIT_STATUS_CODE_WIDTH = 3
export const GIT_STATUS_PATH_OFFSET = 3
export const GIT_NUMSTAT_PATH_OFFSET = 2
export const GIT_PARSE_INT_RADIX = 10

/**
 * Report paths verbatim, not C-quoted.
 *
 * `core.quotePath` defaults to true, so git prints `"caf\\303\\251.txt"` for any path with
 * non-ASCII or special bytes - and the parser could only strip the quotes, leaving the escape
 * sequence as a literal. Those parsed paths are the pathspec of every panel commit, so a single
 * accented filename anywhere in the working tree made staging fail with
 * "pathspec ... did not match any files" and committed nothing. Verified against real git.
 *
 * Applied to the reads whose output becomes a path we hand back to git.
 */
export const GIT_RAW_PATHS = ['-c', 'core.quotePath=false'] as const

/**
 * Treat every pathspec as a literal path.
 *
 * Pathspecs are globs by default, so a filename containing glob syntax reaches files the user did not
 * select: verified that `git add -- 'file[ab].txt'` also stages `filea.txt`. Every path here comes from
 * `git status`, i.e. it is already an exact path, so glob expansion can only ever be wrong.
 */
export const GIT_LITERAL_PATHS = ['--literal-pathspecs'] as const

/**
 * Split, a scratch index would leave a `sharedindex.<hash>` in `.git` per write. Sparse, Git 2.53
 * crashed (SIGSEGV) adding an untracked file outside the cone to a copy, and diffing it.
 */
export const SCRATCH_INDEX_CONFIG = [
  '-c',
  'core.splitIndex=false',
  '-c',
  'index.sparse=false',
] as const

/**
 * The options of a numstat of untracked files only, which no submodule can be (a nested repository
 * is left out of the files added for it): no `--raw`, which writes each path again with its modes
 * and hashes, about 2.5 times the output, past the 5 MiB a Git read is allowed at a few thousand
 * long paths.
 */
export const UNTRACKED_NUMSTAT_OPTIONS = ['--numstat', '-z'] as const
