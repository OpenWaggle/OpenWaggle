import type { ExtensionMainBrokerSdk } from './sdk-types.js'

/** Whether the extension package was installed globally or for a single project. */
export type ExtensionMainPackageScope =
  | { readonly kind: 'global' }
  | { readonly kind: 'project'; readonly projectPath: string }

/** Identity metadata passed to a `trusted.main` extension's `activate(context)` entrypoint. */
export interface ExtensionMainIdentity {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly packagePath: string
  readonly scope: ExtensionMainPackageScope
  readonly contentHash: string
}

/** Context passed by OpenWaggle to a `trusted.main` extension module's `activate(context)`. */
export interface ExtensionMainRuntimeContext {
  readonly extension: ExtensionMainIdentity
  readonly sdk: ExtensionMainBrokerSdk
}

/** Cleanup callback returned by `activate(context)`, run when the extension stops or reloads. */
export type ExtensionMainCleanup = () => void | Promise<void>

export type ExtensionMainActivateResult = undefined | ExtensionMainCleanup

/** Entrypoint exported by a `trusted.main` extension module (`export function activate(...)`). */
export type ExtensionMainActivate = (
  context: ExtensionMainRuntimeContext,
) => ExtensionMainActivateResult | Promise<ExtensionMainActivateResult>

/** Module shape loaded from `manifest.trusted.main`. */
export interface ExtensionMainModule {
  readonly activate: ExtensionMainActivate
}
