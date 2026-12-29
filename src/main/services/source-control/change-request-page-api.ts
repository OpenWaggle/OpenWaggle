import { type SafeDecodeFailure, type SafeDecodeSuccess, safeDecodeUnknown } from '@shared/schema'
import {
  changeRequestListQuerySchema,
  changeRequestReadOptionsSchema,
  changeRequestSectionRequestSchema,
} from '@shared/schemas/change-request-page'
import { changeRequestWriteSchema } from '@shared/schemas/change-request-write'
import type {
  ChangeRequestWriteCandidate,
  ChangeRequestWriteResult,
} from '@shared/types/change-request-write'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import type { ChangeRequestPageBackend } from './change-request-page-backend'
import { readReviewFigure } from './change-request-page-figure'
import { listChangeRequestsForWindow } from './change-request-page-list'
import { applyChangeRequestWrite, changeRequestWriteCandidate } from './change-request-page-writes'
import { forgetCachedRequest, readChangeRequestSectionByUrl } from './change-request-url-reads'

/*
 * What the Host's dispatcher calls for the Pull requests page's channels (ADR 0108). Each decodes
 * its window argument here, in the pull request tools' module, with a schema the main bundle hands
 * over (pull-request-tools-module-file.ts), so the main bundle carries none of the reads. A refused
 * argument comes back as `invalid`, which the dispatcher answers as it answers any bad Host UI
 * argument.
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

/**
 * A window argument and the read options after it, decoded together; `fresh` reads past the cache,
 * `cached` reads only the Host's last-known list snapshot, and `host` narrows a list read.
 */
function withOptions<A>(result: SafeDecodeSuccess<A> | SafeDecodeFailure, rawOptions: unknown) {
  const options =
    rawOptions === undefined ? null : safeDecodeUnknown(changeRequestReadOptionsSchema, rawOptions)
  const failed = !result.success ? result : options?.success === false ? options : null
  const decoded:
    | SafeDecodeSuccess<{
        readonly value: A
        readonly fresh: boolean
        readonly cached: boolean
        readonly host?: string
      }>
    | SafeDecodeFailure =
    failed ??
    (result.success
      ? {
          success: true,
          data: {
            value: result.data,
            fresh: options?.success === true && options.data.fresh === true,
            cached: options?.success === true && options.data.cached === true,
            ...(options?.success === true && options.data.host !== undefined
              ? { host: options.data.host }
              : {}),
          },
        }
      : result)
  return decoded
}

const NO_ARGUMENT: SafeDecodeSuccess<null> = { success: true, data: null }

/** `change-requests:list`, with its optional `{ fresh, cached, host }`. */
export function listChangeRequestsFromWindow(
  raw: unknown,
  backend: ChangeRequestPageBackend,
  rawOptions?: unknown,
) {
  return decoded(
    withOptions(safeDecodeUnknown(changeRequestListQuerySchema, raw), rawOptions),
    ({ value, fresh, cached, host }) =>
      listChangeRequestsForWindow(value, backend, {
        fresh,
        cached,
        ...(host === undefined ? {} : { host }),
      }),
  )
}

/** `change-requests:figure`, with its optional `{ fresh: true }`. */
export function readReviewFigureFromWindow(
  backend: ChangeRequestPageBackend,
  rawOptions?: unknown,
) {
  return decoded(withOptions(NO_ARGUMENT, rawOptions), ({ fresh }) =>
    readReviewFigure(backend, fresh),
  )
}

/**
 * `change-request:read`, its section decoded here; the dispatcher decoded the target. `fresh`
 * drops the request's cached reads first, so this section and the next ones are read again.
 */
export function readChangeRequestFromWindow(
  target: LinkedChangeRequestTarget,
  rawSection: unknown,
  backend: ChangeRequestPageBackend,
  rawOptions?: unknown,
) {
  return decoded(
    withOptions(safeDecodeUnknown(changeRequestSectionRequestSchema, rawSection), rawOptions),
    async ({ value, fresh }) => {
      if (fresh) await forgetCachedRequest(target, backend)
      return readChangeRequestSectionByUrl(target, value, backend)
    },
  )
}

/**
 * `change-requests:write-candidate` (`phase` `candidate`) and `write-confirmed` (`apply`), the
 * write decoded here; the dispatcher decoded the target.
 */
export function writeChangeRequestFromWindow(
  target: LinkedChangeRequestTarget,
  rawWrite: unknown,
  phase: 'candidate' | 'apply',
  backend: ChangeRequestPageBackend,
) {
  return decoded(safeDecodeUnknown(changeRequestWriteSchema, rawWrite), async (write) => {
    const answer: ChangeRequestWriteCandidate | ChangeRequestWriteResult =
      phase === 'candidate'
        ? await changeRequestWriteCandidate(target, write, backend)
        : await applyChangeRequestWrite(target, write, backend)
    return answer
  })
}
