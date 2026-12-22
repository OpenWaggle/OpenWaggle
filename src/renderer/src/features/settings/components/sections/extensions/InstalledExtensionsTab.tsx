import type { ExtensionDirectoryEntry } from '@shared/extensions-directory/contract'
import type {
  ExtensionContributionRegistryView,
  ExtensionPackageSummary,
} from '@shared/types/extensions'
import { useState } from 'react'
import { ExtensionDiagnostics } from '../ExtensionDiagnostics'
import { InstalledExtensionDetails } from './InstalledExtensionDetails'
import { InstalledExtensionRow } from './InstalledExtensionRow'
import { directoryEntryFor, type ExtensionScopeGroup, packageKey } from './extensions-page-model'

export interface InstalledTabActions {
  readonly setEnabled: (extensionPackage: ExtensionPackageSummary, enabled: boolean) => void
  readonly setProjectDisabled: (
    extensionPackage: ExtensionPackageSummary,
    projectPath: string,
    disabled: boolean,
  ) => void
  readonly update: (extensionPackage: ExtensionPackageSummary) => void
  readonly remove: (extensionPackage: ExtensionPackageSummary) => void
}

export interface InstalledTabBusy {
  /** The extension a switch or project change is saving. */
  readonly mutatingId: string | null
  /** The install action running, as `useExtensionInstallActions` names it. */
  readonly actionKey: string | null
}

function rowBusy(extensionPackage: ExtensionPackageSummary, busy: InstalledTabBusy) {
  const updating = busy.actionKey === `update:${extensionPackage.packagePath}`
  const removing = busy.actionKey === `remove:${extensionPackage.packagePath}`
  return {
    updating,
    removing,
    any: busy.actionKey !== null || busy.mutatingId === extensionPackage.id,
  }
}

function RegistryDiagnostics({
  registry,
}: {
  readonly registry: ExtensionContributionRegistryView | null
}) {
  const diagnostics = registry?.diagnostics ?? []
  if (diagnostics.length === 0) return null
  return (
    <section
      aria-label="Extension contribution registry diagnostics"
      className="rounded-lg border border-border bg-bg-secondary/30 p-3"
    >
      <h3 className="text-xs font-semibold text-text-secondary">
        Contribution registry diagnostics
      </h3>
      <p className="mt-0.5 text-xs text-text-muted">
        Some extension contributions could not be registered.
      </p>
      <ExtensionDiagnostics diagnostics={diagnostics} />
    </section>
  )
}

/** The rows of `extensionId` in every scope, open from the start ("Manage in Extensions"). */
function initiallyExpanded(groups: readonly ExtensionScopeGroup[], extensionId?: string) {
  const keys: ReadonlySet<string> = new Set(
    groups
      .flatMap((group) => group.packages)
      .filter((extensionPackage) => extensionPackage.id === extensionId)
      .map(packageKey),
  )
  return keys
}

/** Installed (N): the extensions of each scope as compact rows that open their details. */
export function InstalledExtensionsTab({
  groups,
  entries,
  registry,
  busy,
  projectLabel,
  actions,
  openExtensionId,
}: {
  readonly groups: readonly ExtensionScopeGroup[]
  readonly entries: readonly ExtensionDirectoryEntry[]
  readonly registry: ExtensionContributionRegistryView | null
  readonly busy: InstalledTabBusy
  readonly projectLabel: (projectPath: string) => string
  readonly actions: InstalledTabActions
  /** An extension whose details start open, as another page asked. */
  readonly openExtensionId?: string
}) {
  const [expanded, setExpanded] = useState(() => initiallyExpanded(groups, openExtensionId))
  function toggle(key: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.key} aria-label={group.title} className="space-y-2">
          <div>
            <h3 className="text-xs font-semibold text-text-secondary">{group.title}</h3>
            <p className="text-xs text-text-muted">{group.subtitle}</p>
          </div>
          {group.packages.length === 0 ? (
            <p className="rounded-lg border border-border bg-bg-secondary/30 px-3 py-4 text-xs text-text-muted">
              No extensions installed yet. Install one above, or find one in Browse.
            </p>
          ) : (
            <ul className="overflow-hidden rounded-lg border border-border bg-bg-secondary/30">
              {group.packages.map((extensionPackage) => {
                const key = packageKey(extensionPackage)
                const state = rowBusy(extensionPackage, busy)
                return (
                  <InstalledExtensionRow
                    key={key}
                    extensionPackage={extensionPackage}
                    entry={directoryEntryFor(entries, extensionPackage)}
                    expanded={expanded.has(key)}
                    busy={state}
                    actions={{
                      onToggleDetails: () => toggle(key),
                      onSetEnabled: (enabled) => actions.setEnabled(extensionPackage, enabled),
                      onUpdate: () => actions.update(extensionPackage),
                      onRemove: () => actions.remove(extensionPackage),
                    }}
                  >
                    <InstalledExtensionDetails
                      extensionPackage={extensionPackage}
                      registry={registry}
                      busy={state.any}
                      projectLabel={projectLabel}
                      onSetProjectDisabled={(projectPath, disabled) =>
                        actions.setProjectDisabled(extensionPackage, projectPath, disabled)
                      }
                    />
                  </InstalledExtensionRow>
                )
              })}
            </ul>
          )}
        </section>
      ))}
      <RegistryDiagnostics registry={registry} />
    </div>
  )
}
