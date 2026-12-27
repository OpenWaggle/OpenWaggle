import { Schema } from '@shared/schema'
import type { ChangeRequestFailure, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { JsonObject } from '@shared/types/json'
import { type GitlabApi, mergeRequestPath } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import { ok, onRequest } from './gitlab-driver-context'

/*
 * A review's comments go out as draft notes and are then published one by one, by the ids this
 * call created. GitLab's `bulk_publish` publishes every pending draft the person has on the merge
 * request, ones they started on GitLab's website included; its `ids` field limits that, but the
 * docs give no version for it and an older host drops a field it does not know, so it would
 * publish them all. When a draft or a publish fails, the drafts this call created and did not
 * publish are deleted, so a retry does not post them twice. The failure says what was published
 * and what waits unpublished.
 *
 * Calls: one per draft, one per publish, and one delete per draft left after a failure.
 */

const DraftSchema = Schema.Struct({ id: Schema.Number })

function draftsPath(target: ChangeRequestTarget) {
  return `${mergeRequestPath(target.repository, target.number)}/draft_notes`
}

/** The most glab processes deleting drafts at once; a large review has one draft per comment. */
const DELETES_AT_ONCE = 4

/**
 * Deletes the drafts, a few at a time since they are independent; answers how many could not be
 * deleted. A draft already gone counts as deleted.
 */
async function removeDrafts(api: GitlabApi, target: ChangeRequestTarget, ids: readonly number[]) {
  const queue = [...ids]
  let failed = 0
  const deleter = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const path = `${draftsPath(target)}/${id}`
      const outcome = await api.rest({ method: 'DELETE', path }, Schema.Unknown)
      if (!outcome.ok && outcome.code !== 'not-found') failed += 1
    }
  }
  await Promise.all(Array.from({ length: Math.min(DELETES_AT_ONCE, ids.length) }, deleter))
  return failed
}

function comments(count: number) {
  return count === 1 ? '1 comment' : `${count} comments`
}

/** The failure, with what happened to this review's drafts after it. */
async function settle(
  api: GitlabApi,
  target: ChangeRequestTarget,
  failure: ChangeRequestFailure,
  progress: {
    readonly published: number
    readonly unpublished: readonly number[]
    readonly saving: boolean
  },
) {
  const left = await removeDrafts(api, target, progress.unpublished)
  // A lost answer may hide one more draft, saved or published, whose id this call never got.
  const unanswered = failure.code === 'unknown'
  const published =
    progress.published === 0
      ? 'Nothing of this review was published'
      : `GitLab published ${unanswered ? 'at least ' : ''}${comments(progress.published)} of this review`
  const rest =
    left === 0
      ? 'the drafts it had saved were removed.'
      : `${comments(left)} ${left === 1 ? 'waits' : 'wait'} unpublished in your pending review on GitLab.`
  const lost =
    unanswered && progress.saving
      ? ' The comment GitLab did not answer for may also wait there.'
      : ''
  return gitlabFailure(failure.code, `${failure.message} ${published}; ${rest}${lost}`, {
    ...(failure.attention === undefined ? {} : { attention: failure.attention }),
    ...(failure.retryAt === undefined ? {} : { retryAt: failure.retryAt }),
  })
}

/** Saves each draft, then publishes the saved ones by id, in order. */
export async function postDrafts(
  api: GitlabApi,
  target: ChangeRequestTarget,
  drafts: readonly JsonObject[],
) {
  const path = draftsPath(target)
  const saved: number[] = []
  for (const draft of drafts) {
    const made = onRequest(
      target,
      await api.rest({ method: 'POST', path, body: draft }, DraftSchema),
    )
    if (!made.ok) {
      return settle(api, target, made, { published: 0, unpublished: saved, saving: true })
    }
    saved.push(made.value.id)
  }
  for (const [index, id] of saved.entries()) {
    const published = onRequest(
      target,
      await api.rest({ method: 'PUT', path: `${path}/${id}/publish` }, Schema.Unknown),
    )
    if (!published.ok) {
      return settle(api, target, published, {
        published: index,
        unpublished: saved.slice(index),
        saving: false,
      })
    }
  }
  return ok(null)
}
