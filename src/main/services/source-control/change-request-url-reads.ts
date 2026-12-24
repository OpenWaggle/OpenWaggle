import type { ChangeRequestSectionRequest } from '@shared/types/change-request-page'
import type {
  ChangeRequestSectionRead,
  LinkedChangeRequestTarget,
} from '@shared/types/linked-change-request'
import type { ChangeRequestPageBackend } from './change-request-page-backend'
import { readPageSection } from './change-request-page-sections'
import { readByUrl, requestTarget } from './change-request-url-target'

/*
 * A window's reads of one change request named by its URL: its checks and its conversation, for
 * the Change request inspector and the Session Summary, and the Pull requests page's sections
 * (issue #702). They go through the one change-request service, so they share its cache and the
 * host's rate-limit budget with the agent's tools and the watches. They load with the pull request
 * tools' module (pull-request-tools-module-file.ts) on the first read; the Host passes its live
 * services in.
 */

/**
 * One section of the request a URL names, as the driver read it: its checks on the head (each
 * check's state, URL, required flag and times), its conversation, review threads and timeline, or
 * a section of the Pull requests page (change-request-page-sections.ts). The inspector's two do not
 * page; `truncated` says the host holds more than was read.
 */
export async function readChangeRequestSectionByUrl(
  target: LinkedChangeRequestTarget,
  request: ChangeRequestSectionRequest,
  backend: ChangeRequestPageBackend,
) {
  if (request === 'checks') {
    const read: ChangeRequestSectionRead = {
      section: request,
      outcome: await readByUrl(target, backend, (service, named) => service.checks(named)),
    }
    return read
  }
  if (request === 'conversation') {
    const read: ChangeRequestSectionRead = {
      section: request,
      outcome: await readByUrl(target, backend, (service, named) => service.activity(named)),
    }
    return read
  }
  return readPageSection(target, request, backend)
}

/**
 * Drops the service's cached reads of the request a URL names, for a window's Refresh; nothing is
 * read and nobody is told. An address that names no request drops nothing; its read refuses it.
 */
export async function forgetCachedRequest(
  target: LinkedChangeRequestTarget,
  backend: ChangeRequestPageBackend,
) {
  const request = await requestTarget(target, backend.access)
  if ('ok' in request) return
  await backend.service().use(async (service) => {
    service.forget(request)
    return { ok: true, value: null }
  })
}
