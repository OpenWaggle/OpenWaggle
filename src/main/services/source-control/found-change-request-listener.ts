import type { VcsChangeRequest } from '@shared/types/change-request'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type { ChangeRequestChange } from './change-request-service-changes'
import type { ChangeRequestRead } from './change-request-service-core'
import { createLogger } from '../../logger'

const logger = createLogger('found-change-request')

/** A change request a lookup found for a working tree's branch (the VCS remote status). */
export interface FoundChangeRequest {
  readonly workingPath: string
  readonly refName: string
  readonly changeRequest: VcsChangeRequest
}

type FoundChangeRequestListener = (found: FoundChangeRequest) => void

let listener: FoundChangeRequestListener | null = null

/**
 * The Session Host links each request a branch lookup finds to the Sessions working there
 * (glossary: Linked change request). Only one listener is installed; the release removes it.
 */
export function installFoundChangeRequestListener(next: FoundChangeRequestListener) {
  listener = next
  return () => {
    if (listener === next) listener = null
  }
}

/** Reported by the lookup; a listener's failure never fails the status that found the request. */
export function reportFoundChangeRequest(found: FoundChangeRequest) {
  try {
    listener?.(found)
  } catch (error) {
    logger.warn('A found change request could not be reported', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * What the change-request service learned about one request: a summary or detail a driver
 * answered, or a change it reported, with a way to read the request's summary through the service.
 */
export type ChangeRequestNotice =
  | { readonly kind: 'read'; readonly read: ChangeRequestRead }
  | {
      readonly kind: 'changed'
      readonly change: ChangeRequestChange
      readonly readSummary: () => Promise<ChangeRequestOutcome<ChangeRequestSummary>>
    }

type ChangeRequestNoticeListener = (notice: ChangeRequestNotice) => void

let noticeListener: ChangeRequestNoticeListener | null = null

/**
 * The Session Host's follower of Linked change requests hears what the service reads, without
 * loading the service at startup. Only one listener is installed; the release removes it.
 */
export function installChangeRequestNoticeListener(next: ChangeRequestNoticeListener) {
  noticeListener = next
  return () => {
    if (noticeListener === next) noticeListener = null
  }
}

/** Reported by the service; a listener's failure never fails the read that fed it. */
export function reportChangeRequestNotice(notice: ChangeRequestNotice) {
  try {
    noticeListener?.(notice)
  } catch (error) {
    logger.warn('A change-request notice could not be reported', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
