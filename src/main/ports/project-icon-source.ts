import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'

/** A Git host owner's avatar kept on disk, with when it was fetched (epoch ms). */
export interface CachedProjectAvatar {
  readonly dataUrl: string
  readonly fetchedAt: number
}

/**
 * Where a project's icon comes from (the "Project icon" entry of CONTEXT.md). None of these fail:
 * a file that cannot be read, a network that is down or a cache that cannot be written is the
 * answer `null`, so one broken project never stops the others from showing an icon.
 */
export interface ProjectIconSourceShape {
  /** A `data:image/...` URL for the first icon found in the project folder, or null. */
  readonly findLocalIcon: (projectPath: string) => EffectType<string | null>
  /** The owner of the project's `origin` repository when it is on github.com, or null. */
  readonly readGitHubOwner: (projectPath: string) => EffectType<string | null>
  readonly readCachedAvatar: (owner: string) => EffectType<CachedProjectAvatar | null>
  readonly writeCachedAvatar: (owner: string, avatar: CachedProjectAvatar) => EffectType<void>
  /** Downloads the owner's public avatar with no credentials; null when it cannot. */
  readonly fetchAvatar: (owner: string) => EffectType<string | null>
}

export class ProjectIconSource extends Context.Service<ProjectIconSource, ProjectIconSourceShape>()(
  '@openwaggle/ProjectIconSource',
) {}
