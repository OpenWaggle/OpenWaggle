import { matchBy } from '@openwaggle/ts-match'
import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestCheckLog } from '@shared/types/change-request-hosted'
import type {
  ChangeRequestPageDetail,
  ChangeRequestSectionRequest,
} from '@shared/types/change-request-page'
import type {
  ChangeRequestSectionRead,
  LinkedChangeRequestTarget,
} from '@shared/types/linked-change-request'
import { redactSourceControlText } from '../../adapters/pi/source-control-tool-redaction'
import type { ChangeRequestPageBackend } from './change-request-page-backend'
import type { ChangeRequestService } from './change-request-service'
import { failure, readByUrl } from './change-request-url-target'

/*
 * The Pull requests page's sections of one request (issue #702, stories 28 and 37 to 45), read by
 * its address through the change-request service. The detail carries what the person may do and
 * what the host can do, so the page hides the rest; a check's log is redacted as the agent's is.
 */

/** Lines of a check's log the page shows; the host may hold more. */
export const PAGE_CHECK_LOG_TAIL_LINES = 400

/** The project here whose repository the request belongs to, or null. */
async function projectOf(backend: ChangeRequestPageBackend, request: ChangeRequestTarget) {
  try {
    return await backend.projectOf(request.repository)
  } catch {
    return null
  }
}

async function readDetail(
  service: ChangeRequestService,
  request: ChangeRequestTarget,
  backend: ChangeRequestPageBackend,
) {
  const capabilities = service.capabilities(request.repository.provider)
  const [detail, permissions, projectPath] = await Promise.all([
    service.detail(request),
    capabilities?.viewerPermissions === true ? service.permissions(request) : null,
    projectOf(backend, request),
  ])
  let outcome: ChangeRequestOutcome<ChangeRequestPageDetail> = detail.ok
    ? failure('unsupported', `OpenWaggle has no driver for ${request.repository.host}.`)
    : detail
  if (detail.ok && capabilities !== null) {
    const value: ChangeRequestPageDetail = {
      detail: detail.value,
      permissions: permissions?.ok === true ? permissions.value : null,
      capabilities,
      projectPath,
    }
    outcome = { ok: true, value }
  }
  return outcome
}

async function readCheckLog(
  service: ChangeRequestService,
  request: ChangeRequestTarget,
  checkId: string,
) {
  const logs = await service.checkLogs(request, {
    checkIds: [checkId],
    tailLines: PAGE_CHECK_LOG_TAIL_LINES,
  })
  if (!logs.ok) return logs
  const log = logs.value.find((entry) => entry.checkId === checkId)
  if (log === undefined) return failure('not-found', 'This check has no log on the host.')
  const value: ChangeRequestCheckLog = {
    ...log,
    log: log.log === null ? null : redactSourceControlText(log.log),
  }
  const outcome: ChangeRequestOutcome<ChangeRequestCheckLog> = { ok: true, value }
  return outcome
}

/**
 * How long one read of a shown detail keeps its host's live events open: the window reads it every
 * minute while it shows it, so a hold outlasts two of those reads and ends soon after the last.
 */
const SHOWN_DETAIL_LIVE_HOLD_MS = 150_000

type PageSectionRequest = Exclude<ChangeRequestSectionRequest, 'checks' | 'conversation'>

type NamedSection<S> = S extends string ? { readonly section: S } : never
type SectionObject =
  | Exclude<PageSectionRequest, string>
  | NamedSection<Extract<PageSectionRequest, string>>

/** Each request as the object form, so one match covers named and parameterised sections. */
function asObject(request: PageSectionRequest) {
  const value: SectionObject = typeof request === 'string' ? { section: request } : request
  return value
}

/** One page section of the request a URL names; nothing it does throws to the window. */
export async function readPageSection(
  target: LinkedChangeRequestTarget,
  request: PageSectionRequest,
  backend: ChangeRequestPageBackend,
) {
  const read: ChangeRequestSectionRead = await matchBy(asObject(request), 'section')
    .with('detail', async ({ section }) => ({
      section,
      outcome: await readByUrl(target, backend, (service, named) => {
        // A shown detail reads every minute; each read keeps the host's live events open.
        service.holdLiveEvents(named, SHOWN_DETAIL_LIVE_HOLD_MS)
        return readDetail(service, named, backend)
      }),
    }))
    .with('files', async ({ section, cursor, headCommit }) => ({
      section,
      outcome: await readByUrl(target, backend, (service, named) =>
        headCommit === undefined
          ? service.diffFiles(named, cursor)
          : service.diffFilesAtCommit(named, { headCommit, cursor }),
      ),
    }))
    .with('patch', async ({ section, path, previousPath, headCommit }) => ({
      section,
      outcome: await readByUrl(target, backend, (service, named) => {
        const file = { path, ...(previousPath === undefined ? {} : { previousPath }) }
        return headCommit === undefined
          ? service.filePatch(named, file)
          : service.filePatchAtCommit(named, { ...file, headCommit })
      }),
    }))
    .with('commits', async ({ section, cursor }) => ({
      section,
      outcome: await readByUrl(target, backend, (service, named) => service.commits(named, cursor)),
    }))
    .with('check-log', async ({ section, checkId }) => ({
      section,
      outcome: await readByUrl(target, backend, (service, named) =>
        readCheckLog(service, named, checkId),
      ),
    }))
    .with('viewed-files', async ({ section }) => ({
      section,
      outcome: await readByUrl(target, backend, (service, named) => service.viewedFiles(named)),
    }))
    .with('reviewer-candidates', async ({ section, query }) => ({
      section,
      outcome: await readByUrl(target, backend, (service, named) =>
        service.reviewerCandidates(named, query),
      ),
    }))
    .with('label-candidates', async ({ section }) => ({
      section,
      outcome: await readByUrl(target, backend, (service, named) => service.labelCandidates(named)),
    }))
    .with('image', async ({ section, source, subjectId }) => ({
      section,
      outcome: await readByUrl(target, backend, (service, named) =>
        service.image(named, { source, subjectId: subjectId ?? null }),
      ),
    }))
    .exhaustive()
  return read
}
