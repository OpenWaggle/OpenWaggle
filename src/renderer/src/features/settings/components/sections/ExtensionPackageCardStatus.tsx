import { match } from '@diegogbrisa/ts-match'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionPackageSummary,
  ExtensionProjectOverrideView,
} from '@shared/types/extensions'
import { AlertTriangle, CircleCheck } from 'lucide-react'
import { cn } from '@/shared/lib/cn'

type StatusPillTone = 'neutral' | 'good' | 'warning' | 'error'

function hasErrorDiagnostics(extensionPackage: ExtensionPackageSummary) {
  return extensionPackage.diagnostics.some((diagnostic) => diagnostic.severity === 'error')
}

function isSdkCompatible(extensionPackage: ExtensionPackageSummary) {
  return extensionPackage.sdkCompatibility?.compatible ?? false
}

function StatusPill({
  children,
  tone,
}: {
  readonly children: string
  readonly tone: StatusPillTone
}) {
  const toneClassName = match(tone)
    .with('good', () => 'bg-success/10 text-success')
    .with('warning', () => 'bg-warning/10 text-warning')
    .with('error', () => 'bg-error/10 text-error-text')
    .with('neutral', () => 'bg-bg-tertiary text-text-tertiary')
    .exhaustive()

  return (
    <span className={cn('rounded px-1.5 py-0.5 text-xs font-medium', toneClassName)}>
      {children}
    </span>
  )
}

function projectOverridePill(projectOverride: ExtensionProjectOverrideView | null) {
  if (!projectOverride) {
    return null
  }

  return (
    projectOverride.disabled
      ? {
          tone: 'warning',
          label: OPENWAGGLE_EXTENSION.PROJECT_OVERRIDE.DISABLED_LABEL,
        }
      : {
          tone: 'neutral',
          label: OPENWAGGLE_EXTENSION.PROJECT_OVERRIDE.ACTIVE_LABEL,
        }
  ) satisfies { readonly tone: StatusPillTone; readonly label: string } | null
}

function projectOverridesSummaryPill(extensionPackage: ExtensionPackageSummary) {
  if (extensionPackage.projectOverride || extensionPackage.projectOverrides.length === 0) {
    return null
  }

  const disabledCount = extensionPackage.projectOverrides.filter(
    (projectOverride) => projectOverride.disabled,
  ).length
  if (disabledCount === 0) {
    return { tone: 'neutral', label: 'All projects active' } satisfies {
      readonly tone: StatusPillTone
      readonly label: string
    }
  }

  return {
    tone: 'warning',
    label: `${disabledCount} project opt-out${disabledCount === 1 ? '' : 's'}`,
  } satisfies { readonly tone: StatusPillTone; readonly label: string }
}

function sdkStatusPill(extensionPackage: ExtensionPackageSummary) {
  if (hasErrorDiagnostics(extensionPackage)) {
    return { tone: 'error', label: 'Invalid' } satisfies {
      readonly tone: StatusPillTone
      readonly label: string
    }
  }
  if (isSdkCompatible(extensionPackage)) {
    return { tone: 'good', label: 'SDK compatible' } satisfies {
      readonly tone: StatusPillTone
      readonly label: string
    }
  }
  return { tone: 'warning', label: 'SDK blocked' } satisfies {
    readonly tone: StatusPillTone
    readonly label: string
  }
}

function ProjectStatusPills({
  extensionPackage,
}: {
  readonly extensionPackage: ExtensionPackageSummary
}) {
  const projectStatus = projectOverridePill(extensionPackage.projectOverride)
  const projectSummaryStatus = projectOverridesSummaryPill(extensionPackage)

  return (
    <>
      {projectStatus ? (
        <StatusPill tone={projectStatus.tone}>{projectStatus.label}</StatusPill>
      ) : null}
      {projectSummaryStatus ? (
        <StatusPill tone={projectSummaryStatus.tone}>{projectSummaryStatus.label}</StatusPill>
      ) : null}
    </>
  )
}

function lifecycleStatus(lifecycle: ExtensionPackageSummary['lifecycle']) {
  if (!lifecycle.enabled) {
    return { tone: 'neutral', label: 'Disabled' } satisfies {
      readonly tone: StatusPillTone
      readonly label: string
    }
  }
  return (
    lifecycle.running
      ? { tone: 'good', label: 'Running' }
      : { tone: 'warning', label: 'Not running' }
  ) satisfies { readonly tone: StatusPillTone; readonly label: string }
}

function LifecycleStatusPills({
  lifecycle,
}: {
  readonly lifecycle: ExtensionPackageSummary['lifecycle']
}) {
  const status = lifecycleStatus(lifecycle)
  return (
    <>
      <StatusPill tone={status.tone}>{status.label}</StatusPill>
      {lifecycle.loadFailed ? (
        <StatusPill tone="error">{OPENWAGGLE_EXTENSION.LIFECYCLE.LOAD_FAILED_LABEL}</StatusPill>
      ) : null}
    </>
  )
}

function BuildStatusPill({
  extensionPackage,
}: {
  readonly extensionPackage: ExtensionPackageSummary
}) {
  if (extensionPackage.buildPlan?.buildRequired !== true) {
    return null
  }

  if (extensionPackage.buildPlan.built) {
    return (
      <StatusPill tone="good">{OPENWAGGLE_EXTENSION.LIFECYCLE.BUILD_SUCCEEDED_LABEL}</StatusPill>
    )
  }
  if (extensionPackage.lifecycle.buildStatus === OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.FAILED) {
    return <StatusPill tone="error">{OPENWAGGLE_EXTENSION.LIFECYCLE.BUILD_FAILED_LABEL}</StatusPill>
  }
  return <StatusPill tone="warning">{OPENWAGGLE_EXTENSION.LIFECYCLE.BUILDING_LABEL}</StatusPill>
}

export function PackageStatusPills({
  extensionPackage,
}: {
  readonly extensionPackage: ExtensionPackageSummary
}) {
  const lifecycle = extensionPackage.lifecycle
  const sdkStatus = sdkStatusPill(extensionPackage)

  return (
    <>
      <StatusPill tone="neutral">{extensionPackage.scope.label}</StatusPill>
      <ProjectStatusPills extensionPackage={extensionPackage} />
      <LifecycleStatusPills lifecycle={lifecycle} />
      <BuildStatusPill extensionPackage={extensionPackage} />
      <StatusPill tone={sdkStatus.tone}>{sdkStatus.label}</StatusPill>
    </>
  )
}

export function PackageStatusIcon({
  extensionPackage,
}: {
  readonly extensionPackage: ExtensionPackageSummary
}) {
  return extensionPackage.lifecycle.running ? (
    <CircleCheck className="size-4 shrink-0 text-success" />
  ) : (
    <AlertTriangle className="size-4 shrink-0 text-warning" />
  )
}
