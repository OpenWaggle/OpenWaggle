/**
 * The CLI shim mutation's contract (cli-shim-mutation-entry.ts): the job cli-shim-mutation-runner.ts
 * hands it.
 */
import { hasStringFields, isOneOf } from '../child-script-job.ts'

/** The file the main build emits the mutation entry to, beside the main bundle. */
export const CLI_SHIM_MUTATION_FILE_NAME = 'cli-shim-mutation-entry.js'

export const CLI_SHIM_MUTATION_MODES = ['create', 'replace', 'remove'] as const
export type CliShimMutationMode = (typeof CLI_SHIM_MUTATION_MODES)[number]

export interface CliShimMutationJob {
  readonly mode: CliShimMutationMode
  /** The shim's file name in the working directory. */
  readonly target: string
  readonly pendingName: string
  /** `dev:ino` of the command directory, the helper's working directory. */
  readonly expectedDirectory: string
  /** `dev:ino` of the shim being replaced or removed; `missing` for a create. */
  readonly expectedIdentity: string
  /** SHA-256 (hex) of the shim being replaced or removed; `missing` for a create. */
  readonly expectedDigest: string
}

export function isCliShimMutationJob(value: unknown): value is CliShimMutationJob {
  return (
    hasStringFields(value, [
      'target',
      'pendingName',
      'expectedDirectory',
      'expectedIdentity',
      'expectedDigest',
    ]) &&
    'mode' in value &&
    isOneOf(value.mode, CLI_SHIM_MUTATION_MODES)
  )
}
