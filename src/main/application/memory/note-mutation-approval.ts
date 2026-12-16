/**
 * The user's approval before a note mutation (#622 decision 15, ADR 0088). A save or a removal in
 * a Run that read outside content, or any save once the user turned on "Ask me before saving",
 * waits on an inline NEEDS DECISION card: Don't save, Edit… or Save note. The agent's tool call
 * waits with it. It is a question addressed to the user (`user-input`), so no access mode answers
 * it on their behalf, and only the desktop app may answer it (`respondents: 'person'`): the Host
 * refuses an answer from an agent's tools, the CLI or an MCP client, so a planted note does not
 * read "Confirmed by you" through those paths (ADR 0088, amended 2026-12-16). A same-user program
 * holding the local credential, an agent's shell included, can still pose as the app.
 */
import type { AgentLoopConfirmInteraction } from '@shared/types/agent-loop-interaction'
import type { SessionId } from '@shared/types/brand'
import type { AgentTransportEvent } from '@shared/types/stream'
import {
  noteApprovalReason,
  noteApprovalReasonText,
  type OutsideContent,
} from '../../domain/memory/outside-content'
import { createLogger } from '../../logger'
import { requestAgentLoopInteraction } from '../agent-loop-interaction-broker'

const logger = createLogger('memory')

/**
 * What the agent asked to change: one note to save, with the text of the notes it corrects or
 * merges, or the text of the notes to remove.
 */
export type NoteMutation =
  | {
      readonly kind: 'save'
      readonly text: string
      /** The details saved with the note, already scrubbed. */
      readonly details?: string
      readonly replaces?: readonly string[]
    }
  | { readonly kind: 'remove'; readonly texts: readonly string[] }

/**
 * `go-ahead`: no approval was needed. `approved`: the user approved it, with their own wording
 * when they edited a save; the note is then confirmed by them. `unanswered`: the Run stopped, or
 * its deadline passed, before the user answered.
 */
export type NoteMutationDecision =
  | { readonly kind: 'go-ahead' }
  | { readonly kind: 'approved'; readonly editedText?: string }
  | { readonly kind: 'declined' }
  | { readonly kind: 'unanswered' }

export interface NoteMutationApproval {
  /** Never rejects. */
  readonly decide: (mutation: NoteMutation) => Promise<NoteMutationDecision>
}

/** For a Run that never saves (a Waggle): it has no one to ask, so nothing goes ahead. */
export const UNASKABLE_NOTE_APPROVAL: NoteMutationApproval = {
  decide: () => Promise.resolve({ kind: 'unanswered' }),
}

export interface NoteMutationApprovalInput {
  readonly sessionId: SessionId
  readonly runId: string
  /** The Run's outside content so far, read when the mutation is asked for. */
  readonly outsideContent: () => OutsideContent | null
  /** Settings > Memory, "Ask me before saving". */
  readonly askEverySave: boolean
  /** The Run's event stream, which records the card in the transcript. */
  readonly onEvent: (event: AgentTransportEvent) => void
  readonly signal: AbortSignal
  readonly newInteractionId?: () => string
  readonly now?: () => number
}

function mutationText(mutation: NoteMutation) {
  return mutation.kind === 'save' ? mutation.text : mutation.texts.join('\n')
}

/** The notes a correction replaces; none for a plain save or a removal. */
function replacedTexts(mutation: NoteMutation) {
  return mutation.kind === 'save' ? (mutation.replaces ?? []) : []
}

/** The details a save keeps with the note; none for a removal. */
function savedDetails(mutation: NoteMutation) {
  return mutation.kind === 'save' ? mutation.details : undefined
}

function titleOf(mutation: NoteMutation) {
  if (mutation.kind === 'remove') {
    return mutation.texts.length === 1 ? 'Remove this note?' : 'Remove these notes?'
  }
  return replacedTexts(mutation).length === 0 ? 'Save this note?' : 'Update this note?'
}

function approvalInteraction(
  input: NoteMutationApprovalInput,
  mutation: NoteMutation,
  reason: string,
) {
  const text = mutationText(mutation)
  const replaces = replacedTexts(mutation)
  const replacing = replaces.length === 0 ? '' : `\n\nReplaces:\n${replaces.join('\n')}`
  const details = savedDetails(mutation)
  const detailing = details === undefined ? '' : `\n\nDetails:\n${details}`
  const interaction: AgentLoopConfirmInteraction = {
    interactionId: (input.newInteractionId ?? (() => crypto.randomUUID()))(),
    sessionId: input.sessionId,
    runId: input.runId,
    kind: 'confirm',
    source: 'pi-ui',
    createdAt: (input.now ?? Date.now)(),
    title: titleOf(mutation),
    // What a surface without the note card shows: the command line, a notification, the transcript.
    message: `${text}${detailing}${replacing}\n\n${reason}`,
    purpose: 'user-input',
    respondents: 'person',
    note: {
      change: mutation.kind,
      text,
      reason,
      ...(replaces.length === 0 ? {} : { replaces }),
      ...(details === undefined ? {} : { details }),
    },
  }
  return interaction
}

async function askUser(input: NoteMutationApprovalInput, mutation: NoteMutation, reason: string) {
  const response = await requestAgentLoopInteraction({
    interaction: approvalInteraction(input, mutation, reason),
    onEvent: input.onEvent,
    signal: input.signal,
  })
  // A stopped Run settles the card with its fallback, a refusal the user never gave.
  if (input.signal.aborted || response.kind !== 'confirm') {
    const unanswered: NoteMutationDecision = { kind: 'unanswered' }
    return unanswered
  }
  if (!response.accepted) {
    const declined: NoteMutationDecision = { kind: 'declined' }
    return declined
  }
  const edited = mutation.kind === 'save' && response.noteText !== undefined
  const approved: NoteMutationDecision =
    edited && response.noteText !== mutation.text
      ? { kind: 'approved', editedText: response.noteText }
      : { kind: 'approved' }
  return approved
}

export function createNoteMutationApproval(input: NoteMutationApprovalInput) {
  const approval: NoteMutationApproval = {
    decide: async (mutation) => {
      const reason = noteApprovalReason({
        outside: input.outsideContent(),
        askEverySave: input.askEverySave,
      })
      if (reason === null) return { kind: 'go-ahead' }
      try {
        return await askUser(input, mutation, noteApprovalReasonText(reason))
      } catch (error) {
        // The Run's deadline for answers passed; the broker already settled the card.
        logger.warn('A note approval ended without an answer', {
          sessionId: input.sessionId,
          runId: input.runId,
          error: error instanceof Error ? error.message : String(error),
        })
        return { kind: 'unanswered' }
      }
    },
  }
  return approval
}
