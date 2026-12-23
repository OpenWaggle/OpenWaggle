import type { ExtensionInstallScope } from '@shared/types/extension-install'
import type {
  ExtensionContributionRegistryView,
  ExtensionPackageSummary,
} from '@shared/types/extensions'
import { formatDisplayPath } from '@/shared/lib/display-path'
import { tildifyPath } from '@/shared/lib/tildify-path'
import { ExtensionDiagnostics } from '../ExtensionDiagnostics'
import { ManifestBadges } from '../ExtensionManifestBadges'
import { PackageStatusPills } from '../ExtensionPackageCardStatus'
import { PackageMetadata } from '../ExtensionPackageMetadata'
import { ExtensionPackageRequirements } from '../ExtensionPackageRequirements'
import { ProjectOverrideActions } from '../ExtensionProjectOverrideActions'
import { SettingsContributionHost } from '../SettingsContributionHost'
import { summarizePackageContributions } from '../extension-contribution-summary-model'
import { visiblePackageDiagnostics } from '../extension-package-card-model'
import { ExtensionAllowedLinks } from './ExtensionAllowedLinks'
import { registryForPackage } from './extensions-page-model'

function displayRootsOf(extensionPackage: ExtensionPackageSummary) {
  return extensionPackage.scope.kind === 'project' && extensionPackage.scope.projectPath
    ? [extensionPackage.scope.projectPath]
    : []
}

function displayedPath(extensionPackage: ExtensionPackageSummary) {
  return extensionPackage.scope.kind === 'project'
    ? formatDisplayPath(extensionPackage.packagePath, [extensionPackage.scope.projectPath])
    : tildifyPath(extensionPackage.packagePath)
}

/** The package's scope as the Host keys its note link Allows; null for a project with no path. */
function installScopeOf(extensionPackage: ExtensionPackageSummary) {
  const { scope } = extensionPackage
  if (scope.kind !== 'project') {
    const global: ExtensionInstallScope = { kind: 'global' }
    return global
  }
  if (scope.projectPath === undefined) return null
  const project: ExtensionInstallScope = { kind: 'project', projectPath: scope.projectPath }
  return project
}

/**
 * Everything about one installed extension (issue #671): where it is and where it came from, its
 * state, what it contributes and declares, its build and diagnostics, which projects use it, and
 * the settings sections the extension itself adds.
 */
export function InstalledExtensionDetails({
  extensionPackage,
  registry,
  busy,
  projectLabel,
  onSetProjectDisabled,
}: {
  readonly extensionPackage: ExtensionPackageSummary
  readonly registry: ExtensionContributionRegistryView | null
  readonly busy: boolean
  readonly projectLabel: (projectPath: string) => string
  readonly onSetProjectDisabled: (projectPath: string, disabled: boolean) => void
}) {
  const displayRoots = displayRootsOf(extensionPackage)
  const allowScope = installScopeOf(extensionPackage)
  const packageRegistry = registryForPackage(registry, extensionPackage)
  const entries = packageRegistry?.entries ?? []
  const source = extensionPackage.installSource
  return (
    <section
      aria-label={`Details of ${extensionPackage.manifest?.name ?? extensionPackage.id}`}
      className="space-y-3 border-t border-border bg-bg-secondary/30 px-4 py-3 text-xs"
    >
      {extensionPackage.manifest?.description ? (
        <p className="text-text-secondary">{extensionPackage.manifest.description}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <PackageStatusPills extensionPackage={extensionPackage} />
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-text-tertiary md:grid-cols-[max-content_1fr]">
        <dt className="text-text-muted">Path</dt>
        <dd className="truncate font-mono text-text-secondary">
          {displayedPath(extensionPackage)}
        </dd>
        <dt className="text-text-muted">Installed from</dt>
        <dd className="truncate text-text-secondary">
          {source === null
            ? 'Placed in the extension folder by hand'
            : `${source.source} (${source.kind}${source.pinned ? ', pinned' : ''})`}
        </dd>
      </dl>
      <PackageMetadata
        extensionPackage={extensionPackage}
        contributionSummary={entries.length > 0 ? summarizePackageContributions(entries) : null}
        displayRoots={displayRoots}
      />
      <ExtensionPackageRequirements
        requirements={extensionPackage.requirements}
        displayRoots={displayRoots}
      />
      {allowScope === null ? null : (
        <ExtensionAllowedLinks
          extensionId={extensionPackage.id}
          extensionName={extensionPackage.manifest?.name ?? extensionPackage.id}
          scope={allowScope}
        />
      )}
      <ManifestBadges extensionPackage={extensionPackage} />
      <div className="flex flex-wrap gap-2">
        <ProjectOverrideActions
          extensionPackage={extensionPackage}
          busy={busy}
          projectLabel={projectLabel}
          onSetProjectDisabled={onSetProjectDisabled}
        />
      </div>
      <ExtensionDiagnostics
        diagnostics={visiblePackageDiagnostics(extensionPackage)}
        displayRoots={displayRoots}
      />
      <SettingsContributionHost registry={packageRegistry} />
    </section>
  )
}
