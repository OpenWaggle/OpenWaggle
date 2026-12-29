import type { SchemaType } from '@shared/schema'
import type { changeRequestWriteSchema } from '@shared/schemas/change-request-write'
import type { ChangeRequestFailureCode } from './change-request-driver'
import type { ChangeRequestDetail } from './change-request-hosted'
import type { SourceControlAttention } from './source-control'

/*
 * The Pull requests page's writes (ADR 0108). The person is the actor: there is no approval card.
 * A write that cannot be undone (a merge, closing the request, deleting its branch, approving
 * workflow runs that run a contributor's code) asks through
 * a native confirmation in the desktop app's main process, after the Host checked it against a
 * fresh read. A merge and a review stay pinned to the head commit the person saw.
 */

/** One write, told apart by `action`. */
export type ChangeRequestWrite = SchemaType<typeof changeRequestWriteSchema>

/** Writes the desktop app confirms with the person before the Host applies them. */
export const CONFIRMED_CHANGE_REQUEST_WRITES = [
  'merge',
  'close',
  'delete-branch',
  'approve-workflow-runs',
] as const satisfies readonly ChangeRequestWrite['action'][]

/** A selected check the host did not re-run, and the host's reason. */
export interface ChangeRequestCheckNotRerun {
  readonly checkId: string
  readonly reason: string
}

/** What a write answered. Every `message` is a sentence a person reads. */
export type ChangeRequestWriteResult =
  | {
      readonly status: 'done'
      /** The request after the write, when the host answered it; otherwise read it again. */
      readonly detail: ChangeRequestDetail | null
      /**
       * `rerun-checks` only: the selected checks the host refused while it re-ran the others. A
       * re-run the host refused for every selected check is `refused`, never `done`.
       */
      readonly notRerun?: readonly ChangeRequestCheckNotRerun[]
      /** A sentence to show beside the success (`ChangeRequestValue.notice`). */
      readonly notice?: string
    }
  | {
      /** The host or the request cannot do this now (`unsupported`, `forbidden`, `rejected`). */
      readonly status: 'refused'
      readonly code: ChangeRequestFailureCode
      readonly message: string
      readonly attention?: SourceControlAttention
    }
  | {
      /** The head is not the one the person saw; nothing was written. */
      readonly status: 'head-moved'
      readonly headCommit: string | null
      readonly message: string
    }
  | { readonly status: 'cancelled'; readonly message: string }
  | {
      readonly status: 'failed'
      readonly code: ChangeRequestFailureCode
      readonly message: string
      readonly attention?: SourceControlAttention
      /** Epoch milliseconds after which a rate-limited write may be tried again. */
      readonly retryAt?: number
    }

/** The texts of the native confirmation for one write. */
export interface ChangeRequestWriteConfirmation {
  readonly title: string
  readonly message: string
  readonly detail: string
  readonly confirmLabel: string
}

/**
 * The Host's answer before a write (`change-requests:write-candidate`): `ready` to apply it,
 * `confirm` to ask the person first, or why it cannot be applied.
 */
export type ChangeRequestWriteCandidate =
  | { readonly status: 'ready' }
  | { readonly status: 'confirm'; readonly confirmation: ChangeRequestWriteConfirmation }
  | Exclude<ChangeRequestWriteResult, { readonly status: 'done' }>
