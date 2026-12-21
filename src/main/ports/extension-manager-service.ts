import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'
import type { ExtensionDiscoveryError } from '../errors'
import type { DiscoveredExtensionPackage } from '../extensions/types'

export interface ListExtensionPackagesInput {
  readonly projectPath?: string | null
}

export interface ExtensionManagerServiceShape {
  readonly listPackages: (
    input: ListExtensionPackagesInput,
  ) => EffectType<readonly DiscoveredExtensionPackage[], ExtensionDiscoveryError>
}

export class ExtensionManagerService extends Context.Service<
  ExtensionManagerService,
  ExtensionManagerServiceShape
>()('@openwaggle/ExtensionManagerService') {}

/**
 * Discovery of the extension folders as they are on disk, with no automatic build: what an install
 * reads while it holds the folder's lock, which a build of up to 10 minutes must not hold. Every
 * other caller uses `ExtensionManagerService`, which builds pending packages first.
 */
export class ExtensionPackageDiscovery extends Context.Service<
  ExtensionPackageDiscovery,
  ExtensionManagerServiceShape
>()('@openwaggle/ExtensionPackageDiscovery') {}
