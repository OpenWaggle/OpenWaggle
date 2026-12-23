import { match } from '@openwaggle/ts-match'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionInstallResult,
  ExtensionInstallScope,
  ExtensionInstallSourceKind,
  ExtensionUpdateEntry,
} from '@shared/types/extension-install'
import type { ExtensionPackageSummary } from '@shared/types/extensions'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useProviderStore } from '@/features/providers/state'
import { sameInstallSource } from '@/features/settings/components/sections/extensions/extensions-page-model'
import { usePreferencesStore } from '@/features/settings/state'
import { applyChangedSettings } from '@/features/settings/state/settings-change-sync'
import { invalidateExtensionPackageQueries } from '@/queries/extensions'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('extensions-install')

export interface ExtensionInstallNotice {
  readonly tone: 'success' | 'error'
  readonly text: string
}

/** Browse and the install box install for every project, as `openwaggle extensions install`. */
const ALL_PROJECTS: ExtensionInstallScope = { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND }

export function packageInstallScope(extensionPackage: ExtensionPackageSummary) {
  const { scope } = extensionPackage
  const installScope: ExtensionInstallScope =
    scope.kind === OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND && scope.projectPath !== undefined
      ? { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath: scope.projectPath }
      : ALL_PROJECTS
  return installScope
}

function titleOf(extensionPackage: ExtensionPackageSummary) {
  return extensionPackage.manifest?.name ?? extensionPackage.id
}

function sameScope(left: ExtensionInstallScope, right: ExtensionInstallScope) {
  return left.kind === OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND
    ? right.kind === left.kind && right.projectPath === left.projectPath
    : right.kind === left.kind
}

/** Where a replaced install came from, as the install notice says it. */
const SOURCE_KIND_WORDS: Readonly<Record<ExtensionInstallSourceKind, string>> = {
  npm: 'npm',
  git: 'git',
  zip: 'a zip',
  folder: 'a folder',
}

/**
 * The notice of an install. `installed` is the page's list from before it, so an install that
 * replaced the same id from another source (a folder, a zip, another package or repository) says
 * so instead of calling it a reinstall.
 */
function installMessage(
  result: ExtensionInstallResult,
  installed: readonly ExtensionPackageSummary[],
) {
  const { extension } = result
  const title = extension.name ?? extension.id
  const version = extension.version === null ? '' : ` ${extension.version}`
  if (!result.replaced) return `Installed ${title}${version}.`
  const previous = installed.find(
    (each) => each.id === extension.id && sameScope(packageInstallScope(each), extension.scope),
  )?.installSource
  if (previous === undefined || previous === null || extension.source === null) {
    return `Reinstalled ${title}${version}.`
  }
  return sameInstallSource(previous, extension.source)
    ? `Reinstalled ${title}${version}.`
    : `Replaced ${title}, which was installed from ${SOURCE_KIND_WORDS[previous.kind]}.`
}

function updateMessage(title: string, entry: ExtensionUpdateEntry | undefined) {
  if (entry === undefined) {
    throw new Error(`${title} has no install source to update from.`)
  }
  if (entry.status === 'failed') {
    throw new Error(entry.message ?? `${title} could not be updated.`)
  }
  return match(entry.status)
    .with('updated', () => `Updated ${title} to ${entry.toVersion ?? 'its latest version'}.`)
    .with('pinned', () => `${title} is pinned to ${entry.fromVersion ?? 'its version'}.`)
    .with('linked', () => `${title} runs from its folder; edit the folder to change it.`)
    .with('unchanged', () => `${title} is up to date.`)
    .exhaustive()
}

/**
 * Install, update and remove for the Extensions page (issue #671), through the Session Host's
 * install channels. One action runs at a time; `busyKey` names it so its button shows progress.
 * `installed` is the page's installed list, which an install's notice compares with.
 */
export function useExtensionInstallActions(installed: readonly ExtensionPackageSummary[]) {
  const queryClient = useQueryClient()
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [notice, setNotice] = useState<ExtensionInstallNotice | null>(null)

  async function run(key: string, action: () => Promise<string | null>) {
    setBusyKey(key)
    setNotice(null)
    try {
      const message = await action()
      if (message === null) return false
      await invalidateExtensionPackageQueries(queryClient)
      await useProviderStore.getState().loadProviderModels(usePreferencesStore.getState().settings)
      setNotice({ tone: 'success', text: message })
      return true
    } catch (error) {
      logger.warn('Extension action failed', { key, error: String(error) })
      setNotice({ tone: 'error', text: ipcFailureMessage(error, 'The extension action failed.') })
      return false
    } finally {
      setBusyKey(null)
    }
  }

  function install(source: string) {
    return run(`install:${source}`, async () => {
      const result = await api.installExtension({ source, scope: ALL_PROJECTS })
      return installMessage(result, installed)
    })
  }

  function chooseAndInstall(kind: 'zip' | 'folder') {
    return run(`install:${kind}`, async () => {
      const chosen = await api.selectExtensionInstallSource(kind)
      if (chosen === null) return null
      const result = await api.installExtension({ source: chosen, scope: ALL_PROJECTS })
      return `Installed ${result.extension.name ?? result.extension.id}.`
    })
  }

  function update(extensionPackage: ExtensionPackageSummary) {
    return run(`update:${extensionPackage.packagePath}`, async () => {
      const result = await api.updateExtensions({
        scope: packageInstallScope(extensionPackage),
        extensionId: extensionPackage.id,
      })
      return updateMessage(
        titleOf(extensionPackage),
        result.extensions.find((entry) => entry.id === extensionPackage.id),
      )
    })
  }

  function remove(extensionPackage: ExtensionPackageSummary) {
    const title = titleOf(extensionPackage)
    return run(`remove:${extensionPackage.packagePath}`, async () => {
      const confirmed = await api.showConfirm(
        `Remove ${title}?`,
        extensionPackage.installSource?.kind === 'folder'
          ? 'OpenWaggle stops it and forgets it. The folder it runs from stays where it is.'
          : 'OpenWaggle stops it and deletes its files. The data it stored is kept.',
      )
      if (!confirmed) return null
      const result = await api.uninstallExtension({
        scope: packageInstallScope(extensionPackage),
        extensionId: extensionPackage.id,
      })
      // The Host forgot the package's note link Allows; the other windows hear it, this one reads.
      await applyChangedSettings()
      return result.removal === 'unlinked'
        ? `Removed ${title}; its folder stays.`
        : `Removed ${title}.`
    })
  }

  /** Drops the last action's message, once the person moves on (another tab). */
  function clearNotice() {
    setNotice(null)
  }

  return { busyKey, notice, clearNotice, install, chooseAndInstall, update, remove }
}
