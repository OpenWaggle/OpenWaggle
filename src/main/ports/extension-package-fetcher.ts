import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'

export interface FetchExtensionPackageInput {
  readonly kind: 'npm' | 'git'
  /** The source in Pi's form: `npm:<spec>` or `git:<repository>[@ref]`. */
  readonly source: string
  /** An empty private folder the fetcher may fill; the caller removes it. */
  readonly stagingDirectory: string
}

export interface FetchedExtensionPackage {
  /** The fetched package's folder, which should hold `openwaggle.extension.json`. */
  readonly packageRoot: string
  /**
   * For npm, the folder npm put the package's dependencies in beside it (they are hoisted next to
   * the package, not inside it); null for git, whose dependencies are inside `packageRoot`.
   */
  readonly hoistedDependenciesRoot: string | null
}

/** Downloads an npm package or clones a git repository for an extension install (issue #671). */
export interface ExtensionPackageFetcherShape {
  readonly fetch: (input: FetchExtensionPackageInput) => EffectType<FetchedExtensionPackage, Error>
}

export class ExtensionPackageFetcher extends Context.Service<
  ExtensionPackageFetcher,
  ExtensionPackageFetcherShape
>()('@openwaggle/ExtensionPackageFetcher') {}
