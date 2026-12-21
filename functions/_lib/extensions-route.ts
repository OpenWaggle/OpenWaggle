/**
 * `/api/v1/extensions`: the published extension list (issue #671, ADR 0094). The scheduled
 * extensions-list workflow builds it and stores it with `PUT`; the website's extensions page and
 * the app's Browse view read it with `GET`. The list is public, so a read is never refused for
 * coming from a browser, while a write is refused unless it comes from the job.
 */
import { EXTENSIONS_DIRECTORY_LIMITS } from '../../src/shared/extensions-directory/contract'
import { validateExtensionDirectory } from '../../src/shared/extensions-directory/validation'
import { bearerTokenMatches } from './bearer-token'
import type { KeyValueStore } from './cloudflare'
import { configuredValue, extensionsStore } from './environment'
import {
  carriesBrowserOrigin,
  HTTP_STATUS,
  JSON_CONTENT_TYPE,
  jsonResponse,
  parseJsonBytes,
  readLimitedBody,
} from './http'
import { notConfigured, refused } from './job-request'
import type { RouteResult } from './request-log'
import type { RouteContext } from './route-context'

/** KV key of the published list, in `EXTENSIONS_KV`. */
export const EXTENSIONS_LIST_KEY = 'extensions-list:v1'

/**
 * How long a browser, or a cache on the way, may reuse a read: the list changes every few hours at
 * most. The app does not use it; it keeps the list it fetched for up to an hour, unless **Check for
 * new extensions** asks for a new one (`extension-directory-service.ts`).
 */
const LIST_MAX_AGE_SECONDS = 300
const LIST_CACHE_CONTROL = `public, max-age=${String(LIST_MAX_AGE_SECONDS)}`
/**
 * How long each data center reuses its KV read of the list, so most reads skip the trip to KV's
 * central store. A new list reaches this endpoint's answers up to 60 seconds after publication, a
 * website visitor up to {@link LIST_MAX_AGE_SECONDS} later, and the app up to an hour later.
 */
export const LIST_KV_CACHE_TTL_SECONDS = 60

/** The methods the route serves, for the `Allow` header of a 405. */
export const EXTENSIONS_ROUTE_METHODS = ['GET', 'HEAD', 'PUT'] as const

type Admission =
  | { readonly ok: true; readonly store: KeyValueStore }
  | { readonly ok: false; readonly result: RouteResult }

function storeMissing() {
  const result: RouteResult = {
    response: jsonResponse(HTTP_STATUS.serviceUnavailable, {
      error: 'EXTENSIONS_KV is not bound',
    }),
    outcome: 'skipped',
  }
  return result
}

/**
 * `GET`: the stored list as it was published, or 404 before the first publication. `HEAD`: the
 * same headers and status, without the body.
 */
async function serveList(context: RouteContext) {
  const store = extensionsStore(context.environment)
  if (store === undefined) return storeMissing()
  const stored = await store.get(EXTENSIONS_LIST_KEY, { cacheTtl: LIST_KV_CACHE_TTL_SECONDS })
  if (stored === null) {
    const missing: RouteResult = {
      response: jsonResponse(HTTP_STATUS.notFound, { error: 'no extension list is published' }),
      outcome: 'rejected',
      field: 'list',
    }
    return missing
  }
  const response = new Response(context.request.method === 'HEAD' ? null : stored, {
    status: HTTP_STATUS.ok,
    headers: {
      'Cache-Control': LIST_CACHE_CONTROL,
      'Content-Type': JSON_CONTENT_TYPE,
      'X-Content-Type-Options': 'nosniff',
    },
  })
  const served: RouteResult = { response, outcome: 'accepted' }
  return served
}

/** The checks a write passes before its body is read: no browser, the job's token, KV bound. */
async function admitPublisher(context: RouteContext) {
  const { request, environment } = context
  if (carriesBrowserOrigin(request)) {
    const admission: Admission = {
      ok: false,
      result: refused(HTTP_STATUS.forbidden, 'origin', 'browser requests are not accepted'),
    }
    return admission
  }
  const token = configuredValue(environment.EXTENSIONS_LIST_TOKEN)
  if (token === undefined) {
    const admission: Admission = {
      ok: false,
      result: notConfigured('EXTENSIONS_LIST_TOKEN is not set'),
    }
    return admission
  }
  if (!(await bearerTokenMatches(request.headers.get('Authorization'), token))) {
    const admission: Admission = {
      ok: false,
      result: refused(HTTP_STATUS.unauthorized, 'authorization', 'invalid token'),
    }
    return admission
  }
  const store = extensionsStore(environment)
  if (store === undefined) {
    const admission: Admission = { ok: false, result: notConfigured('EXTENSIONS_KV is not bound') }
    return admission
  }
  const admission: Admission = { ok: true, store }
  return admission
}

/** The request body as a valid list, or the refusal to answer with. */
async function readList(request: Request) {
  const body = await readLimitedBody(request.body, EXTENSIONS_DIRECTORY_LIMITS.MAX_BYTES)
  if (!body.ok) {
    const status =
      body.reason === 'too large' ? HTTP_STATUS.payloadTooLarge : HTTP_STATUS.badRequest
    return { ok: false, result: refused(status, 'list', `the list is ${body.reason}`) } as const
  }
  const parsed = parseJsonBytes(body.bytes)
  if (!parsed.ok) {
    return {
      ok: false,
      result: refused(HTTP_STATUS.badRequest, 'list', 'the list is not JSON'),
    } as const
  }
  const valid = validateExtensionDirectory(parsed.value)
  if (!valid.ok) {
    return {
      ok: false,
      result: refused(HTTP_STATUS.badRequest, 'list', `${valid.field} ${valid.reason}`),
    } as const
  }
  return { ok: true, list: valid.value } as const
}

/** `PUT`: replaces the stored list with a valid one from the list job. */
async function publishList(context: RouteContext) {
  const admission = await admitPublisher(context)
  if (!admission.ok) return admission.result
  const read = await readList(context.request)
  if (!read.ok) return read.result
  const entries = read.list.entries.length
  await admission.store.put(EXTENSIONS_LIST_KEY, JSON.stringify(read.list))
  const stored: RouteResult = {
    response: jsonResponse(HTTP_STATUS.ok, { stored: entries }),
    outcome: 'accepted',
    accepted: entries,
  }
  return stored
}

export async function handleExtensionsRequest(context: RouteContext) {
  return context.request.method === 'PUT' ? publishList(context) : serveList(context)
}
