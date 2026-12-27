import type { GitRunStackedActionResult, VcsStatus } from '@shared/types/git'
import { BROWSER_CREATE } from '@shared/utils/change-request-browser-url'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'

export interface CreatedRequest {
  readonly title: string
  readonly url: string
}

export type ChangeRequestComposerOutcome =
  | {
      readonly kind: 'failed'
      readonly branchName: string | null
      readonly fallbackUrl: string | null
      readonly message: string
    }
  | {
      readonly kind: 'request-output-failed'
      readonly request: CreatedRequest
      readonly message: string
      readonly retryPersisted: boolean
    }
  | {
      readonly kind: 'created-request'
      readonly request: CreatedRequest
      readonly commitOutputMessage: string | null
    }
  | { readonly kind: 'completed'; readonly commitOutputMessage: string | null }

export function startsOnDefaultRef(status: VcsStatus | null) {
  return status?.defaultRef != null && status.refName === status.defaultRef
}

export function resolveBrowserUrl(fallbackUrl: string | null, vcsStatus: VcsStatus | null) {
  return fallbackUrl ?? vcsStatus?.changeRequest?.url ?? null
}

/**
 * Whether the host has a page that opens a new request: what the remote status says once it
 * answers, and until then (or when the driver's support did not load) the provider's own table.
 */
export function offersBrowserPage(vcsStatus: VcsStatus | null) {
  const answered = vcsStatus?.changeRequestCreation?.browserCreate
  if (answered !== undefined) return answered
  const provider = vcsStatus?.sourceControlProvider
  return provider ? BROWSER_CREATE[provider.id] : true
}

export function outputRecordingError(shortLabel: string) {
  return `${shortLabel} was created, but it could not be added to this session's Outputs. Retry adding it without creating another ${shortLabel}.`
}

export function creationError(cause: unknown, shortLabel: string) {
  return ipcFailureMessage(cause, `Could not create ${shortLabel}.`)
}

export function createdToast(shortLabel: string, commitOutputMessage: string | null) {
  return {
    message: commitOutputMessage ?? `${shortLabel} created.`,
    variant: commitOutputMessage ? ('error' as const) : ('success' as const),
  }
}

function withCommitOutput(message: string, result: GitRunStackedActionResult) {
  return result.commitOutput?.ok === false ? `${message} ${result.commitOutput.message}` : message
}

export function resolveChangeRequestComposerOutcome(result: GitRunStackedActionResult) {
  if (!result.ok) {
    return {
      kind: 'failed',
      branchName: result.branch?.name ?? null,
      fallbackUrl: result.fallbackUrl ?? null,
      message: withCommitOutput(result.message, result),
    } satisfies ChangeRequestComposerOutcome
  }
  const commitOutputMessage = result.commitOutput?.ok === false ? result.commitOutput.message : null
  if (!result.changeRequest) {
    return { kind: 'completed', commitOutputMessage } satisfies ChangeRequestComposerOutcome
  }
  const request = { title: result.changeRequest.title, url: result.changeRequest.url }
  if (result.changeRequestOutput?.ok === false) {
    return {
      kind: 'request-output-failed',
      request,
      retryPersisted: result.changeRequestOutput.retryPersisted,
      message: withCommitOutput(result.changeRequestOutput.message, result),
    } satisfies ChangeRequestComposerOutcome
  }
  return {
    kind: 'created-request',
    request,
    commitOutputMessage,
  } satisfies ChangeRequestComposerOutcome
}
