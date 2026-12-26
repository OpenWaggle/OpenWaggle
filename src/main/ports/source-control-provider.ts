import type {
  ChangeRequestCheckoutResult,
  ChangeRequestResult,
  OpenChangeRequestPayload,
  SourceControlAuthResult,
  SourceControlProviderId,
  SourceControlRepositoryIdentity,
} from '@shared/types/git'

/** A fork-parent answer: the parent (or null for none), or a failed lookup worth retrying. */
export type ForkParentLookup =
  | { readonly ok: true; readonly parent: SourceControlRepositoryIdentity | null }
  | { readonly ok: false }

/** The head of a change request opened from a fork. */
export interface ForkChangeRequestHead {
  readonly ref: string
  /** GitHub owner of the fork. */
  readonly owner: string
  /** Full GitLab path of the fork project (`namespace/project`). */
  readonly repository: string
}

/** The providers served by a CLI adapter; TanStack Source is served by its driver alone. */
export type SourceControlCliProviderId = Exclude<SourceControlProviderId, 'tanstack-source'>

/**
 * Source control provider port (ADR 0012). Implemented by CLI-backed adapters
 * (gh / glab). All methods return discriminated-union results and never throw;
 * missing CLI or auth failures are surfaced as typed failures. The change-request drivers
 * (ports/change-request-driver.ts) read, list and merge; the CLI keeps the sign-in check, the
 * CLI create and the checkout of a request's branch (ADR 0098).
 */
export interface SourceControlProvider {
  readonly id: SourceControlProviderId
  readonly authStatus: (projectPath: string) => Promise<SourceControlAuthResult>
  readonly openChangeRequest: (
    projectPath: string,
    payload: OpenChangeRequestPayload,
  ) => Promise<ChangeRequestResult>
  /**
   * Check a change request out into the working tree at `projectPath` (used to
   * seed a Session worktree). `reference` is a number, URL, or branch name.
   */
  readonly checkoutChangeRequest: (
    projectPath: string,
    reference: string,
  ) => Promise<ChangeRequestCheckoutResult>
}
