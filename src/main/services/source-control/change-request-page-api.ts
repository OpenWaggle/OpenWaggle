import { type SafeDecodeFailure, type SafeDecodeSuccess, safeDecodeUnknown } from '@shared/schema'
import {
  changeRequestListQuerySchema,
  changeRequestSectionRequestSchema,
} from '@shared/schemas/change-request-page'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import type { ChangeRequestPageBackend } from './change-request-page-backend'
import { listChangeRequestsForWindow } from './change-request-page-list'
import { readChangeRequestSectionByUrl } from './change-request-url-reads'

/*
 * What the Host's dispatcher calls for the Pull requests page's channels (ADR 0108). Each decodes
 * its window argument here, in the pull request tools' module, so the main bundle carries neither
 * the schemas nor the reads. A refused argument comes back as `invalid`, which the dispatcher
 * answers as it answers any bad Host UI argument.
 */

export type ChangeRequestWindowAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly invalid: string }

async function decoded<A, T>(
  result: SafeDecodeSuccess<A> | SafeDecodeFailure,
  run: (value: A) => Promise<T>,
) {
  const answer: ChangeRequestWindowAnswer<T> = result.success
    ? { ok: true, value: await run(result.data) }
    : { ok: false, invalid: result.issues.join('; ') }
  return answer
}

/** `change-requests:list` */
export function listChangeRequestsFromWindow(raw: unknown, backend: ChangeRequestPageBackend) {
  return decoded(safeDecodeUnknown(changeRequestListQuerySchema, raw), (query) =>
    listChangeRequestsForWindow(query, backend),
  )
}

/** `change-request:read`, its section decoded here; the dispatcher decoded the target. */
export function readChangeRequestFromWindow(
  target: LinkedChangeRequestTarget,
  rawSection: unknown,
  backend: ChangeRequestPageBackend,
) {
  return decoded(safeDecodeUnknown(changeRequestSectionRequestSchema, rawSection), (section) =>
    readChangeRequestSectionByUrl(target, section, backend),
  )
}

export { readReviewFigure } from './change-request-page-figure'
