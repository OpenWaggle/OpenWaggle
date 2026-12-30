import type { SchemaType } from '@shared/schema'
import type { gitWorkingTreeMutatePayloadSchema } from '@shared/schemas/git-requests'
import type { GitRunStackedActionFailure, GitRunStackedActionResult } from './vcs'

/**
 * What the Session Host read before a revert of the whole working tree (ADR 0079). A client shows
 * its own confirmation, then sends the fingerprint back; the Host reverts only if it still matches.
 */
export interface GitRevertAllCandidate {
  /** HEAD and the working tree as one value; null when Git could not read them, and then the Host refuses the revert. */
  readonly fingerprint: string | null
  /** The revert covers files outside the opened folder, because that folder is not the root. */
  readonly wholeRepository: boolean
  /**
   * The effective `status.showUntrackedFiles` (usually the person's global config) is `no`, so the
   * revert keeps untracked files. Optional for a Host that predates it, which always deletes them.
   */
  readonly keepsUntrackedFiles?: boolean
}

/** A confirmation a client asks before a stacked action runs, with the words to show. */
export interface GitStackedActionConfirmation {
  readonly title: string
  readonly description: string
  readonly continueLabel: string
}

/** The Session Host's plan for a stacked action before anything runs (ADR 0012, ADR 0079). */
export type GitStackedActionPlan =
  | {
      readonly ok: true
      /** Checked again under the mutation lock. Null when it could not be read. */
      readonly targetIdentity: string | null
      readonly confirmation: GitStackedActionConfirmation | null
    }
  | { readonly ok: false; readonly result: GitRunStackedActionFailure }

/**
 * A confirmed stacked action. `target-changed` means the branch or push destination changed after
 * the plan, so nothing ran and the person reviews the action again.
 */
export type GitStackedActionRunConfirmedResult =
  | { readonly kind: 'ran'; readonly result: GitRunStackedActionResult }
  | { readonly kind: 'target-changed' }

export type GitWorkingTreeMutatePayload = SchemaType<typeof gitWorkingTreeMutatePayloadSchema>
export type GitWorkingTreeItemAction = GitWorkingTreeMutatePayload['action']
