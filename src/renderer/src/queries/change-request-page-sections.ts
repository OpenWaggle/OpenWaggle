import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestPageDetail,
  ChangeRequestSectionRequest,
} from '@shared/types/change-request-page'
import type {
  ChangeRequestSectionName,
  ChangeRequestSectionRead,
} from '@shared/types/linked-change-request'
import { queryOptions, skipToken, useQuery } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { changeRequestPageKeys } from './change-request-page-keys'
import { useChangeRequestPageEvents } from './change-request-page-events'
import { useCheckRerunReads } from './change-request-check-reruns'
import { changeRequestChecksQueryOptions } from './change-request-reads'
import { freshReadArguments, LIVE_READ } from './change-request-refresh'

/*
 * The Pull requests page's sections of one request, read by its canonical URL through the Host's
 * change-request service (issue #702, ADR 0108). Every hook answers `{ outcome, refreshing,
 * readAt }`: `outcome` is null while the first read runs, then `{ ok: true, value }` or a failure
 * with a `code` (`not-authenticated`, `not-found`, `forbidden`, `rate-limited` with `retryAt`,
 * `unsupported` for what the host cannot do, ...) and a `message` to show as it is. `readAt` is
 * when the shown outcome arrived, in epoch milliseconds. A null URL (or other required argument)
 * reads nothing. They are read again on `change-requests-changed` for the request and on
 * `session-change-requests-changed` for a Session linked to it.
 */

/** How long a section stays fresh in the window; the Host's service caches it for 10 s as well. */
const SECTION_STALE_MS = 10_000

/** The outcome of the section a hook asked for, or null when the Host answered another. */
type PickSection<T> = (read: ChangeRequestSectionRead) => ChangeRequestOutcome<T> | null

function windowFailure(message: string) {
  const failure: ChangeRequestFailure = { ok: false, code: 'unknown', message }
  return failure
}

/** One section as the Host read it; a call that never reached the Host answers as a failure. */
async function readSection(
  url: string,
  section: ChangeRequestSectionName,
  request: ChangeRequestSectionRequest,
) {
  try {
    return await api.readChangeRequest({ url }, request, ...freshReadArguments(url))
  } catch (error) {
    const read: ChangeRequestSectionRead = {
      section,
      outcome: windowFailure(ipcFailureMessage(error, 'Could not read this change request.')),
    }
    return read
  }
}

function useSection<T>(
  url: string | null,
  section: ChangeRequestSectionName,
  request: ChangeRequestSectionRequest | null,
  pick: PickSection<T>,
  live = false,
) {
  useChangeRequestPageEvents()
  const query = useQuery(
    queryOptions({
      queryKey: changeRequestPageKeys.section(url ?? '', section, request),
      queryFn:
        url === null || request === null ? skipToken : () => readSection(url, section, request),
      staleTime: SECTION_STALE_MS,
      ...(live ? LIVE_READ : {}),
      select: (read) =>
        pick(read) ??
        windowFailure('The Session Host answered with another part of the change request.'),
    }),
  )
  const outcome: ChangeRequestOutcome<T> | null = query.data ?? null
  return { outcome, refreshing: query.isFetching, readAt: query.dataUpdatedAt }
}

/** Query options for one request's page detail; shared by `useChangeRequestDetail` and prefetch. */
export function changeRequestDetailQueryOptions(url: string | null) {
  return queryOptions({
    queryKey: changeRequestPageKeys.section(url ?? '', 'detail', url === null ? null : 'detail'),
    queryFn: url === null ? skipToken : () => readSection(url, 'detail', 'detail'),
    staleTime: SECTION_STALE_MS,
  })
}

/**
 * The request's detail (`ChangeRequestPageDetail`): summary, body, requested reviewers, labels,
 * auto-merge, `behindBase`, head and base refs and commits, the person's `permissions` (null when
 * unknown) and the host's `capabilities`, which say what to hide, and `projectPath`, null when the
 * repository is no project here ("Work on this" is then refused). Read again every minute while
 * the window is visible, and when it is shown again.
 */
export function useChangeRequestDetail(url: string | null) {
  useChangeRequestPageEvents()
  const query = useQuery({
    ...changeRequestDetailQueryOptions(url),
    ...LIVE_READ,
    select: (read) =>
      (read.section === 'detail' ? read.outcome : null) ??
      windowFailure('The Session Host answered with another part of the change request.'),
  })
  const outcome: ChangeRequestOutcome<ChangeRequestPageDetail> | null = query.data ?? null
  return { outcome, refreshing: query.isFetching, readAt: query.dataUpdatedAt }
}

/**
 * The shown request's checks on its head, as `useChangeRequestChecks` reads them for the
 * inspector (the same query), read again every minute while the window is visible and when it is
 * shown again, and about 5 s and 15 s after a re-run of them. The inspector's own hook reads
 * after a re-run too, but does not poll.
 */
export function useChangeRequestDetailChecks(url: string | null) {
  useChangeRequestPageEvents()
  useCheckRerunReads(url)
  const query = useQuery({ ...changeRequestChecksQueryOptions(url), ...LIVE_READ })
  return { outcome: query.data ?? null, refreshing: query.isFetching, readAt: query.dataUpdatedAt }
}

/** Only the keys whose value is given, so an absent parameter keeps the same cache key. */
function given(values: Readonly<Record<string, string | undefined>>) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))
}

/**
 * One page of changed files (`ChangeRequestDiffFiles`); pass `nextCursor` for the next page. With
 * `headCommit`, the diff of the base against that commit (story 43's pinned head); a host without
 * `capabilities.diffAtCommit` answers `unsupported`, and the screen keeps what it read.
 */
export function useChangeRequestFiles(
  url: string | null,
  cursor: string | null = null,
  headCommit?: string,
) {
  return useSection(
    url,
    'files',
    url === null ? null : { section: 'files', cursor, ...given({ headCommit }) },
    (read) => (read.section === 'files' ? read.outcome : null),
  )
}

/**
 * One file's patch (`ChangeRequestFilePatch`); `previousPath` for a renamed file, `headCommit` as
 * for `useChangeRequestFiles`.
 */
export function useChangeRequestPatch(
  url: string | null,
  path: string | null,
  previousPath?: string,
  headCommit?: string,
) {
  return useSection(
    url,
    'patch',
    url === null || path === null
      ? null
      : { section: 'patch', path, ...given({ previousPath, headCommit }) },
    (read) => (read.section === 'patch' ? read.outcome : null),
  )
}

/** One page of commits, oldest first, each with its checks (`ChangeRequestCommits`). */
export function useChangeRequestCommits(url: string | null, cursor: string | null = null) {
  return useSection(url, 'commits', url === null ? null : { section: 'commits', cursor }, (read) =>
    read.section === 'commits' ? read.outcome : null,
  )
}

/** The redacted tail of one check's log (`ChangeRequestCheckLog`), by the id a checks read gave. */
export function useChangeRequestCheckLog(url: string | null, checkId: string | null) {
  return useSection(
    url,
    'check-log',
    url === null || checkId === null ? null : { section: 'check-log', checkId },
    (read) => (read.section === 'check-log' ? read.outcome : null),
  )
}

/** The files the person marked viewed on the host (`ChangeRequestViewedFiles`). */
export function useChangeRequestViewedFiles(url: string | null) {
  return useSection(url, 'viewed-files', url === null ? null : 'viewed-files', (read) =>
    read.section === 'viewed-files' ? read.outcome : null,
  )
}

/** People and teams who can review, matching `query` (`ChangeRequestReviewerCandidates`). */
export function useChangeRequestReviewerCandidates(url: string | null, query: string | null) {
  return useSection(
    url,
    'reviewer-candidates',
    url === null ? null : { section: 'reviewer-candidates', query },
    (read) => (read.section === 'reviewer-candidates' ? read.outcome : null),
  )
}

/** The repository's labels, each marked `applied` (`ChangeRequestLabelCandidates`). */
export function useChangeRequestLabelCandidates(url: string | null) {
  return useSection(url, 'label-candidates', url === null ? null : 'label-candidates', (read) =>
    read.section === 'label-candidates' ? read.outcome : null,
  )
}

/**
 * One image of the description (no `subjectId`) or of a comment, by its address as the Markdown
 * names it (`ChangeRequestImage`): `image` with a `data:` URL to show, or `refused` with a reason
 * (`ChangeRequestImageRefusal`) and a sentence; the screen then shows the alt text with a link to
 * the provider's page. Ask when the image comes into view; a null `source` reads nothing. The Host
 * caches the bytes, so a remount does not fetch again.
 */
export function useChangeRequestImage(
  url: string | null,
  source: string | null,
  subjectId?: string,
) {
  return useSection(
    url,
    'image',
    url === null || source === null ? null : { section: 'image', source, ...given({ subjectId }) },
    (read) => (read.section === 'image' ? read.outcome : null),
  )
}
