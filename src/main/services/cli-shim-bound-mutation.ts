import { runManagedShimMutationInternal } from './cli-shim-mutation-runner'

export interface CliShimMutationServiceInput {
  readonly platform: NodeJS.Platform
  readonly homeDirectory: string
  readonly beforeManagedReplacement?: () => Promise<void>
  readonly beforeManagedCommit?: () => Promise<void>
  readonly afterManagedDisplacement?: () => Promise<void>
  readonly beforeManagedSpawn?: (input: {
    readonly directory: string
    readonly pendingName: string
  }) => Promise<void>
}

export interface ExpectedShim {
  readonly identity: string
  readonly digest: string
}

export interface ManagedShimMutationInput {
  readonly service: CliShimMutationServiceInput
  readonly target: string
  readonly expectedContent?: string
  readonly mode: 'create' | 'replace' | 'remove'
  readonly expectedTarget?: ExpectedShim
}

/**
 * Creates, replaces or removes a managed CLI shim through the mutation helper
 * (cli-shim-mutation-entry.ts) pinned to the command directory.
 */
export function runManagedShimMutation(input: ManagedShimMutationInput) {
  return runManagedShimMutationInternal(input)
}
