import { gitlabFailure } from './gitlab-api-failure'
import { gitlabText } from './gitlab-api-text'

/*
 * The oldest GitLab the driver reads merge requests from, and the fields it reads that GitLab
 * added later (ADR 0109). Every other field of every query is in GitLab 16.3, Free edition
 * included. A query that names a later field is asked again without it when the host answers
 * that the field does not exist, and the host is remembered for the life of the process, so it
 * is asked once in the long form. A field the host lacks that is not listed here means the host
 * is older than the floor.
 */

/** The oldest GitLab release whose merge requests OpenWaggle reads and writes. */
export const GITLAB_FLOOR = '16.3'

/** The later fields, `Type.field`, with the release that added each. */
export const LATER_FIELDS = {
  'MergeRequest.squashReadOnly': '17.10',
  'MergeRequest.resolvableDiscussionsCount': '17.7',
  'MergeRequest.resolvedDiscussionsCount': '17.7',
  'Project.forkedFrom': '17.10',
} as const

export type LaterField = keyof typeof LATER_FIELDS

export const LATER_FIELD_COUNT = Object.keys(LATER_FIELDS).length

/** Per host, the later fields it answered "doesn't exist" for. */
export type HostFields = Map<string, Set<LaterField>>

export function createHostFields() {
  const fields: HostFields = new Map()
  return fields
}

export function isLaterField(field: string): field is LaterField {
  return Object.hasOwn(LATER_FIELDS, field)
}

/**
 * A host that lacks a field GitLab 16.3 has: one sentence, naming the floor and the first missing
 * field that is not a later one, which is the field that shows the floor.
 */
export function olderThanFloor(host: string, missing: readonly string[]) {
  const field = missing.find((name) => !isLaterField(name)) ?? missing[0] ?? ''
  return gitlabFailure(
    'unsupported',
    `OpenWaggle needs GitLab ${GITLAB_FLOOR} or later for merge requests, and GitLab at ${host} lacks ${gitlabText(field)}.`,
  )
}
