import type { ExtensionPackageSummary } from '@shared/types/extensions'
import { Button } from '@/shared/ui/Button'
import { RemoveAction } from './ExtensionPackageLifecycleActions'
import { ProjectOverrideActions } from './ExtensionProjectOverrideActions'
import { type ExtensionPackageCardActions, packageTitle } from './extension-package-card-model'

/*
 * A found extension is on (ADR 0094): installing it was trusting it. The person can turn it off
 * and on again, everywhere or for one project, and remove it. Turning it on again also retries a
 * build or a load that failed.
 */

function EnableAction({
  extensionPackage,
  busy,
  enabled,
  onSetEnabled,
}: {
  readonly extensionPackage: ExtensionPackageSummary
  readonly busy: boolean
  readonly enabled: boolean
  readonly onSetEnabled: (enabled: boolean) => void
}) {
  const enableLabel = enabled ? 'Disable' : 'Enable'
  return (
    <Button
      size="xs"
      variant={enabled ? 'secondary' : 'accent'}
      disabled={busy}
      onClick={() => onSetEnabled(!enabled)}
      aria-label={`${enableLabel} ${packageTitle(extensionPackage)}`}
    >
      {enableLabel}
    </Button>
  )
}

export function PackageActions({
  extensionPackage,
  busy,
  projectLabel,
  actions,
}: {
  readonly extensionPackage: ExtensionPackageSummary
  readonly busy: boolean
  readonly projectLabel: (projectPath: string) => string
  readonly actions: ExtensionPackageCardActions
}) {
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      <EnableAction
        extensionPackage={extensionPackage}
        busy={busy}
        enabled={extensionPackage.lifecycle.enabled}
        onSetEnabled={actions.onSetEnabled}
      />
      <RemoveAction extensionPackage={extensionPackage} busy={busy} onRemove={actions.onRemove} />
      <ProjectOverrideActions
        extensionPackage={extensionPackage}
        busy={busy}
        projectLabel={projectLabel}
        onSetProjectDisabled={actions.onSetProjectDisabled}
      />
    </div>
  )
}
