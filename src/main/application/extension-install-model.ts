import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionInstallSourceView,
  InstalledExtensionView,
} from '@shared/types/extension-install'
import * as Effect from 'effect/Effect'
import {
  type ExtensionInstallSource,
  looksLikeNpmPackageName,
  parseExtensionInstallSource,
  sourceWithoutCredentials,
} from '../domain/extension-install/install-source'
import type { DiscoveredExtensionPackage, ExtensionPackageScope } from '../extensions/types'
import type { ExtensionInstallRecord } from '../ports/extension-install-repository'

/** The views and checks of extension installs (issue #671), apart from the work. */

export function scopeKey(scope: ExtensionPackageScope) {
  return scope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND
    ? OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND
    : `${OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND}:${scope.projectPath}`
}

export function sourceView(record: ExtensionInstallRecord) {
  const view: ExtensionInstallSourceView = {
    kind: record.kind,
    // A record written before credentials were left out may still hold one.
    source: sourceWithoutCredentials(record.source),
    pinned: record.pinned,
  }
  return view
}

export function installedView(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly record: ExtensionInstallRecord | undefined
  readonly enabled: boolean
}) {
  const { extensionPackage } = input
  const view: InstalledExtensionView = {
    id: extensionPackage.id,
    name: extensionPackage.manifest?.name ?? null,
    version: extensionPackage.manifest?.version ?? null,
    scope: extensionPackage.scope,
    packagePath: extensionPackage.packagePath,
    source: input.record === undefined ? null : sourceView(input.record),
    repository: input.record?.repository ?? null,
    enabled: input.enabled,
  }
  return view
}

export function parseSource(source: string) {
  const parsed = parseExtensionInstallSource(source)
  return parsed.ok ? Effect.succeed(parsed.source) : Effect.fail(new Error(parsed.message))
}

export function missingFolderHint(source: ExtensionInstallSource, error: Error) {
  return source.kind === 'folder' && looksLikeNpmPackageName(source.path)
    ? new Error(`${error.message} For an npm package, write npm:${source.path}.`)
    : error
}
