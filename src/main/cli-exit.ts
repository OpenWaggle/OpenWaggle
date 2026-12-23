/**
 * The OpenWaggle CLI's exit codes, one per error kind (#351, `cli-error.ts`). They live apart from
 * the error kinds so the boot shim, which answers `--help`, `--version` and usage errors itself,
 * bundles only these numbers and not the kinds' table.
 */
export const CLI_EXIT = {
  SUCCESS: 0,
  FAILURE: 1,
  USAGE: 2,
  AUTHENTICATION: 3,
  AUTHORIZATION: 4,
  NOT_FOUND: 5,
  CONFLICT: 6,
  TIMEOUT: 7,
  HOST_UNAVAILABLE: 8,
  RESYNC_REQUIRED: 9,
} as const
