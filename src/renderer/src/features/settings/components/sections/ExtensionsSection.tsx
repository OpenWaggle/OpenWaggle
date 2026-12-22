import type { ExtensionDirectoryEntry } from '@shared/extensions-directory/contract'
import type { ExtensionDirectoryView } from '@shared/types/extension-directory'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSessions } from '@/features/sessions/hooks'
import { useExtensionInstallActions } from '@/features/settings/hooks/useExtensionInstallActions'
import { useExtensionsSectionController } from '@/features/settings/hooks/useExtensionsSectionController'
import { usePreferences } from '@/features/settings/hooks/useSettings'
import { useExtensionsPageRequestStore } from '@/features/settings/state/extensions-page-request-store'
import {
  countBrowseShown,
  extensionDirectoryQueryOptions,
  refreshExtensionDirectory,
} from '@/queries/extensions'
import { projectName } from '@/shared/lib/format'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { SettingsSectionContainer } from '../SettingsSectionContainer'
import { ExtensionsErrorAlert, ExtensionsNotice, ExtensionsTabs } from './ExtensionsSectionPanels'
import { BrowseExtensionsTab } from './extensions/BrowseExtensionsTab'
import { ExtensionInstallBox } from './extensions/ExtensionInstallBox'
import { InstalledExtensionsTab } from './extensions/InstalledExtensionsTab'
import { buildScopeGroups, installedEntryIds } from './extensions/extensions-page-model'

const logger = createRendererLogger('extensions-settings')
const NO_ENTRIES: readonly ExtensionDirectoryEntry[] = []

type ExtensionsTab = 'installed' | 'browse'

function requestedProjectPaths(input: {
  readonly selectedProjectPath: string | null
  readonly recentProjects: readonly string[]
  readonly sessionProjectPaths: readonly (string | null)[]
}) {
  const paths = new Set<string>()
  for (const candidate of [
    input.selectedProjectPath,
    ...input.recentProjects,
    ...input.sessionProjectPaths,
  ]) {
    const trimmed = candidate?.trim()
    if (trimmed) paths.add(trimmed)
  }
  return [...paths]
}

function useExtensionDirectory() {
  const queryClient = useQueryClient()
  const query = useQuery(extensionDirectoryQueryOptions())
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  async function refresh() {
    setRefreshing(true)
    setRefreshError(null)
    try {
      await refreshExtensionDirectory(queryClient)
    } catch (error) {
      logger.warn('Extension list refresh failed', { error: String(error) })
      setRefreshError(ipcFailureMessage(error, 'The extension list could not be read.'))
    } finally {
      setRefreshing(false)
    }
  }
  const error =
    refreshError ??
    (query.error ? ipcFailureMessage(query.error, 'The extension list could not be read.') : null)
  return { view: query.data ?? null, loading: query.isPending, refreshing, error, refresh }
}

/**
 * Tells the Host each time Browse is shown, once the list has loaded, for the `extensions_browsed`
 * usage statistics flag (decision Q46). The Host records it only while statistics are on.
 */
function useCountBrowseShown(tab: ExtensionsTab, view: ExtensionDirectoryView | null) {
  const browseShown = tab === 'browse' && view !== null
  useEffect(() => {
    if (!browseShown) return
    countBrowseShown().catch((error: unknown) => {
      logger.warn('Extension list read for Browse failed', { error: String(error) })
    })
  }, [browseShown])
}

/**
 * The open tab. Until the person picks one, the page opens on Browse when nothing is installed and
 * on Installed otherwise, decided once the installed list has loaded (`installedCount` is null
 * before), so installing or removing the first extension does not switch tabs under them.
 */
function useExtensionsTab(
  installedCount: number | null,
  requestedTab: ExtensionsTab | null,
  onSelect: () => void,
) {
  const [chosenTab, setChosenTab] = useState<ExtensionsTab | null>(requestedTab)
  const [openingTab, setOpeningTab] = useState<ExtensionsTab | null>(null)
  if (openingTab === null && installedCount !== null) {
    setOpeningTab(installedCount === 0 ? 'browse' : 'installed')
  }
  function selectTab(next: ExtensionsTab) {
    onSelect()
    setChosenTab(next)
  }
  return { tab: chosenTab ?? openingTab ?? 'installed', selectTab }
}

/**
 * What another page asked the Extensions page to open with, read once as it opens: the tab, and
 * the props that tab starts with.
 */
function useOpeningRequest() {
  const [request] = useState(() => useExtensionsPageRequestStore.getState().request)
  useEffect(() => {
    useExtensionsPageRequestStore.getState().clear()
  }, [])
  return {
    tab: request?.tab ?? null,
    installed: request?.tab === 'installed' ? { openExtensionId: request.extensionId } : {},
    browse: request?.tab === 'browse' ? { initialFilter: request.filter } : {},
  }
}

/**
 * Settings > Extensions (issue #671, ADR 0096): the install box, then Installed (N) and Browse.
 */
export function ExtensionsSection() {
  const { settings } = usePreferences()
  const { sessions } = useSessions()
  const projectPaths = requestedProjectPaths({
    selectedProjectPath: settings.projectPath,
    recentProjects: settings.recentProjects,
    sessionProjectPaths: sessions.map((session) => session.projectPath),
  })
  function projectLabel(projectPath: string) {
    return settings.projectDisplayNames[projectPath]?.trim() || projectName(projectPath)
  }
  const controller = useExtensionsSectionController(projectPaths)
  const packages = controller.view?.packages ?? []
  const installs = useExtensionInstallActions(packages)
  const directory = useExtensionDirectory()
  const request = useOpeningRequest()
  const { tab, selectTab } = useExtensionsTab(
    controller.view === null ? null : packages.length,
    request.tab,
    // An install or removal message belongs to the view it came from.
    installs.clearNotice,
  )
  useCountBrowseShown(tab, directory.view)
  const entries = directory.view?.directory.entries ?? NO_ENTRIES
  const groups = buildScopeGroups({
    packages,
    projectPaths: controller.view?.projectPaths ?? projectPaths,
    projectLabel,
  })
  const installedIds = installedEntryIds(entries, packages)

  return (
    <SettingsSectionContainer className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold text-text-primary">Extensions</h2>
        <p className="text-xs text-text-tertiary">
          Add panels, settings, commands and agent tools. Install from npm, git, a .zip or a folder.
        </p>
      </div>
      <ExtensionInstallBox
        busyKey={installs.busyKey}
        onInstall={installs.install}
        onChoose={(kind) => void installs.chooseAndInstall(kind)}
      />
      <ExtensionsNotice notice={installs.notice} />
      <ExtensionsErrorAlert message={controller.error} />
      <ExtensionsTabs
        selected={tab}
        installedCount={packages.length}
        onSelect={selectTab}
        loading={controller.loading}
        onRefresh={() => void controller.refresh()}
      />
      {tab === 'installed' ? (
        controller.view === null ? (
          <p className="text-xs text-text-muted">
            {controller.loading ? 'Loading extensions…' : 'Extensions could not be listed.'}
          </p>
        ) : (
          <InstalledExtensionsTab
            groups={groups}
            entries={entries}
            registry={controller.contributionRegistry}
            busy={{ mutatingId: controller.updatingExtensionId, actionKey: installs.busyKey }}
            projectLabel={projectLabel}
            {...request.installed}
            actions={{
              setEnabled: (extensionPackage, enabled) =>
                void controller.setEnabled(extensionPackage, enabled),
              setProjectDisabled: (extensionPackage, projectPath, disabled) =>
                void controller.setProjectDisabled(extensionPackage, projectPath, disabled),
              update: (extensionPackage) => void installs.update(extensionPackage),
              remove: (extensionPackage) => void installs.remove(extensionPackage),
            }}
          />
        )
      ) : (
        <>
          <ExtensionsErrorAlert message={directory.error} />
          {directory.view === null ? (
            <p className="text-xs text-text-muted">
              {directory.loading ? 'Loading the extension list…' : null}
            </p>
          ) : (
            <BrowseExtensionsTab
              view={directory.view}
              refreshing={directory.refreshing}
              onRefresh={() => void directory.refresh()}
              {...request.browse}
              installs={{
                installedIds,
                busyKey: installs.busyKey,
                install: (source) => void installs.install(source),
              }}
            />
          )}
        </>
      )}
    </SettingsSectionContainer>
  )
}
