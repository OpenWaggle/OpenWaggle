import type { ChangeRequestActivity } from '@shared/types/change-request-conversation'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDiffFile } from '@shared/types/change-request-hosted'
import type { PullRequestToolEnv } from './pull-request-tool-context'
import {
  answered,
  clipped,
  clippedToBytes,
  fitted,
  PULL_REQUEST_SECTIONS_BYTES,
} from './pull-request-tool-result'
import {
  checksSection,
  conversationSection,
  summarySection,
  threadsSection,
} from './pull-request-tool-sections'
import { resolvePullRequest } from './pull-request-tool-target'
import type { PullRequestReadParameters } from './pull-request-tools-parameters'

/*
 * `pull_request_read`: the sections the agent asks for in one call (story 55). A section that
 * cannot be read says why in its place; the call fails only when every section failed.
 */

/** Patches read at once when diff names no file. */
const DIFF_FILES_AT_ONCE = 10
/** Characters a patch keeps when diff reads several. */
const PATCH_CHARACTERS = 6_000

type Section = (typeof SECTION_ORDER)[number]
const SECTION_ORDER = ['summary', 'conversation', 'threads', 'checks', 'files', 'diff'] as const

function fileRow(file: ChangeRequestDiffFile) {
  return {
    path: file.path,
    ...(file.previousPath === null ? {} : { previousPath: file.previousPath }),
    change: file.change,
    additions: file.additions,
    deletions: file.deletions,
  }
}

type SectionRead = { readonly ok: true; readonly value: object } | ChangeRequestFailure

function shown(value: object) {
  const read: SectionRead = { ok: true, value }
  return read
}

/** A read that failed, as its section shows it. */
function failureOf(failure: ChangeRequestFailure) {
  return { error: failure.message, code: failure.code }
}

/**
 * What to ask for when rows of a files page were left out. The host's page size is fixed, so the
 * only way to more room is reading files without other sections; past that, the diff section
 * names the page's paths and pages on.
 */
function filesCutNote(omitted: number, cursor: string | null, alone: boolean) {
  const left = `${String(omitted)} files of this page were left out to keep the answer under 32 KB.`
  if (alone) {
    return `${left} Read diff${cursor === null ? '' : ' with the same cursor'} for the paths of this page and its nextCursor, or open the request's url.`
  }
  const sameCursor = cursor === null ? '' : ' with the same cursor'
  return `${left} Read files alone${sameCursor} for more room.`
}

async function filesSection(
  env: PullRequestToolEnv,
  target: ChangeRequestTarget,
  cursor: string | null,
  budget: { readonly bytes: number; readonly alone: boolean },
) {
  const page = await env.service((service) => service.diffFiles(target, cursor))
  if (!page.ok) return page
  const { kept, omitted } = fitted(page.value.files.map(fileRow), budget.bytes)
  return shown({
    files: kept,
    // A cursor would page past the rows left out, so it comes only with the whole page.
    ...(omitted > 0
      ? { cut: filesCutNote(omitted, cursor, budget.alone) }
      : { nextCursor: page.value.nextCursor }),
  })
}

/** One changed file's patch, cut to `limit` characters; a renamed file is read by both paths. */
async function patchOf(
  env: PullRequestToolEnv,
  target: ChangeRequestTarget,
  file: ChangeRequestDiffFile,
  limit: number,
) {
  const { path, previousPath } = file
  const input = previousPath === null ? { path } : { path, previousPath }
  const patch = await env.service((service) => service.filePatch(target, input))
  if (!patch.ok) return { path, ...failureOf(patch) }
  return {
    path,
    patch: clipped(patch.value.patch, limit),
    ...(patch.value.truncated ? { hostCut: true } : {}),
  }
}

async function diffSection(
  env: PullRequestToolEnv,
  target: ChangeRequestTarget,
  params: PullRequestReadParameters,
  budget: number,
) {
  const { path } = params
  if (path !== undefined) {
    const patch = await env.service((service) => service.filePatch(target, { path }))
    if (!patch.ok) return patch
    return shown({
      path: patch.value.path,
      patch: clippedToBytes(patch.value.patch, budget),
      ...(patch.value.truncated ? { hostCut: true } : {}),
    })
  }
  const page = await env.service((service) => service.diffFiles(target, params.cursor ?? null))
  if (!page.ok) return page
  const files = page.value.files.slice(0, DIFF_FILES_AT_ONCE)
  const patches = await Promise.all(
    files.map((file) => patchOf(env, target, file, PATCH_CHARACTERS)),
  )
  const { kept } = fitted(patches, budget)
  const notShown = page.value.files.slice(kept.length).map((file) => file.path)
  return shown({
    patches: kept,
    ...(notShown.length > 0 ? { notShown, cut: 'Read diff with path for one of notShown.' } : {}),
    nextCursor: page.value.nextCursor,
  })
}

async function readSection(
  env: PullRequestToolEnv,
  target: ChangeRequestTarget,
  section: Section,
  params: PullRequestReadParameters,
  budget: number,
  activity: () => Promise<ChangeRequestOutcome<ChangeRequestActivity>>,
) {
  if (section === 'summary') {
    const detail = await env.service((service) => service.detail(target))
    return detail.ok ? shown(summarySection(detail.value, detail.account)) : detail
  }
  if (section === 'conversation' || section === 'threads') {
    const read = await activity()
    if (!read.ok) return read
    return shown(
      section === 'conversation'
        ? conversationSection(read.value, budget)
        : threadsSection(read.value, budget),
    )
  }
  if (section === 'checks') {
    const checks = await env.service((service) => service.checks(target))
    return checks.ok ? shown(checksSection(checks.value, budget)) : checks
  }
  if (section === 'files') {
    const alone = new Set(params.sections).size === 1
    return filesSection(env, target, params.cursor ?? null, { bytes: budget, alone })
  }
  return diffSection(env, target, params, budget)
}

export async function readPullRequest(env: PullRequestToolEnv, params: PullRequestReadParameters) {
  const request = await resolvePullRequest(env, params)
  if (!request.ok) return request
  const { target } = request.value
  const asked = new Set<Section>(params.sections ?? ['summary'])
  const sections = SECTION_ORDER.filter((section) => asked.has(section))
  const budget = Math.floor(PULL_REQUEST_SECTIONS_BYTES / sections.length)
  // Conversation and threads come from one read of the request's activity.
  let activity: Promise<ChangeRequestOutcome<ChangeRequestActivity>> | null = null
  const readActivity = () => {
    activity ??= env.service((service) => service.activity(target))
    return activity
  }
  const reads = await Promise.all(
    sections.map((section) => readSection(env, target, section, params, budget, readActivity)),
  )
  const firstFailure = reads.find((read) => !read.ok)
  if (firstFailure && reads.every((read) => !read.ok)) return firstFailure
  return answered({
    request: request.value.label,
    provider: request.value.target.repository.provider,
    ...Object.fromEntries(
      sections.map((section, index) => {
        const read = reads[index]
        return [section, read === undefined || read.ok ? read?.value : failureOf(read)]
      }),
    ),
  })
}
