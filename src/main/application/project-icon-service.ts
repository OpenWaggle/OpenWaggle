import type { ProjectIconResult } from '@shared/types/project-icon'
import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import { ProjectIconSource } from '../ports/project-icon-source'
import { SettingsService } from '../services/settings-service'

/** A downloaded avatar is trusted for this long before the owner's avatar is asked for again. */
export const PROJECT_AVATAR_TTL_MS = 7 * 24 * 60 * 60 * 1000

const NO_ICON = { kind: 'none' } as const satisfies ProjectIconResult

function image(dataUrl: string) {
  return { kind: 'image', dataUrl } as const satisfies ProjectIconResult
}

/** Whether Settings lets a project show its Git host owner's avatar; false when it cannot be read. */
function gitHostAvatarsAllowed() {
  return Effect.gen(function* () {
    const settings = yield* SettingsService
    const current = yield* settings.get()
    return current.useGitHostProjectAvatars
  }).pipe(Effect.orElseSucceed(() => false))
}

function ownerAvatar(owner: string) {
  return Effect.gen(function* () {
    const source = yield* ProjectIconSource
    const now = yield* Clock.currentTimeMillis
    const cached = yield* source.readCachedAvatar(owner)
    if (cached !== null && now - cached.fetchedAt < PROJECT_AVATAR_TTL_MS) return cached.dataUrl
    const fetched = yield* source.fetchAvatar(owner)
    if (fetched === null) return cached?.dataUrl ?? null
    yield* source.writeCachedAvatar(owner, { dataUrl: fetched, fetchedAt: now })
    return fetched
  })
}

/**
 * The image for a project's icon: one the project holds itself, else its GitHub owner's avatar
 * while Settings allows it. When it is off, nothing is read from the cache or asked of the
 * network. With neither the answer is `none`, and the renderer draws the project's monogram.
 */
export function resolveProjectIcon(projectPath: string) {
  return Effect.gen(function* () {
    const source = yield* ProjectIconSource
    const local = yield* source.findLocalIcon(projectPath)
    if (local !== null) return image(local)
    if (!(yield* gitHostAvatarsAllowed())) return NO_ICON
    const owner = yield* source.readGitHubOwner(projectPath)
    if (owner === null) return NO_ICON
    const avatar = yield* ownerAvatar(owner)
    return avatar === null ? NO_ICON : image(avatar)
  })
}
