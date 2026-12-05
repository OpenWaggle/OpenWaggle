import { matchBy } from '@diegogbrisa/ts-match'
import type { ExtensionFactory, InlineExtension } from '@earendil-works/pi-coding-agent'
import { DEFAULT_COMPACTION_THRESHOLD_PERCENT } from '@shared/types/settings'
import { loadWithRuntimeFailureIsolation } from '../../../extensions/runtime-load-isolation'
import type { PiChatPromptOptions } from '../chat-system-prompt'
import {
  getRuntimeEnabledPackagePiResourceRoots,
  type RuntimeEnabledOpenWaggleExtensionPackage,
} from '../openwaggle-pi-extension-selection'
import { createPiProjectModelRuntime, type PiProjectModelRuntime } from '../pi-provider-catalog'
import {
  getPiRuntimeExtensionLoadErrors,
  rejectMatchingOpenWaggleExtensionLoadErrors,
} from '../pi-runtime-extension-load-errors'

interface RuntimePackageSelection {
  readonly type: 'runtime-enabled-package'
  readonly packagePath: string
  readonly selection: RuntimeEnabledOpenWaggleExtensionPackage
}

interface RuntimePackagePathSelection {
  readonly type: 'package-path'
  readonly packagePath: string
}

type RuntimeExtensionSelection = RuntimePackageSelection | RuntimePackagePathSelection

export interface PiProjectRuntimeIsolationOptions {
  readonly projectPath: string
  readonly modelReference: string
  readonly fallbackModelReference?: string
  readonly compactionThresholdPercent?: number
  readonly skillToggles?: Readonly<Record<string, boolean>>
  readonly skillAllowlist?: readonly string[]
  readonly extensionFactories?: readonly InlineExtension[]
  readonly trustedExtensionFactories?: readonly ExtensionFactory[]
  readonly systemPromptAppendices?: readonly string[]
  readonly chat?: PiChatPromptOptions
  readonly visualizationDirectory?: string
}

export interface IsolatedPiProjectModelRuntime {
  readonly runtime: PiProjectModelRuntime
  readonly enabledOpenWaggleExtensionPackagePaths: readonly string[]
}

export interface PiRuntimeExtensionIsolationInput {
  readonly enabledOpenWaggleExtensionPackages?: readonly RuntimeEnabledOpenWaggleExtensionPackage[]
  readonly enabledOpenWaggleExtensionPackagePaths?: readonly string[]
  readonly recordOpenWaggleExtensionRuntimeFailure?: (
    selection: RuntimeEnabledOpenWaggleExtensionPackage,
    error: unknown,
    operation: string,
  ) => Promise<void>
}

function packageSelections(packages: readonly RuntimeEnabledOpenWaggleExtensionPackage[]) {
  const result: readonly RuntimeExtensionSelection[] = packages.map((selection) => ({
    type: 'runtime-enabled-package',
    packagePath: selection.packagePath,
    selection,
  }))
  return result
}

function pathSelections(packagePaths: readonly string[]) {
  const selection: readonly RuntimeExtensionSelection[] = packagePaths.map((packagePath) => ({
    type: 'package-path',
    packagePath,
  }))
  return selection
}

function runtimeExtensionSelections(
  input: Pick<
    PiRuntimeExtensionIsolationInput,
    'enabledOpenWaggleExtensionPackages' | 'enabledOpenWaggleExtensionPackagePaths'
  >,
) {
  if (input.enabledOpenWaggleExtensionPackages) {
    return packageSelections(input.enabledOpenWaggleExtensionPackages)
  }

  return pathSelections(input.enabledOpenWaggleExtensionPackagePaths ?? [])
}

function runtimeExtensionResourceRoots(
  selections: readonly RuntimeExtensionSelection[],
  packagePaths: readonly string[],
) {
  const selectedPaths = new Set(packagePaths)
  return selections.flatMap((selection) =>
    matchBy(selection, 'type')
      .with('runtime-enabled-package', (runtimeSelection) =>
        selectedPaths.has(runtimeSelection.packagePath)
          ? getRuntimeEnabledPackagePiResourceRoots(runtimeSelection.selection)
          : [],
      )
      .with('package-path', () => [])
      .exhaustive(),
  )
}

async function recordRuntimeExtensionFailure(input: {
  readonly recordOpenWaggleExtensionRuntimeFailure: PiRuntimeExtensionIsolationInput['recordOpenWaggleExtensionRuntimeFailure']
  readonly selection: RuntimeExtensionSelection
  readonly error: unknown
  readonly operation: string
}) {
  return matchBy(input.selection, 'type')
    .with('runtime-enabled-package', (runtimeSelection) =>
      input.recordOpenWaggleExtensionRuntimeFailure?.(
        runtimeSelection.selection,
        input.error,
        input.operation,
      ),
    )
    .with('package-path', () => undefined)
    .exhaustive()
}

export async function createPiProjectModelRuntimeWithoutOpenWaggleExtensions(
  options: PiProjectRuntimeIsolationOptions,
) {
  return createPiProjectModelRuntime({
    projectPath: options.projectPath,
    modelReference: options.modelReference,
    ...(options.fallbackModelReference
      ? { fallbackModelReference: options.fallbackModelReference }
      : {}),
    compactionThresholdPercent:
      options.compactionThresholdPercent ?? DEFAULT_COMPACTION_THRESHOLD_PERCENT,
    ...(options.skillToggles ? { skillToggles: options.skillToggles } : {}),
    ...(options.skillAllowlist ? { skillAllowlist: options.skillAllowlist } : {}),
    ...(options.extensionFactories ? { extensionFactories: options.extensionFactories } : {}),
    ...(options.trustedExtensionFactories
      ? { trustedExtensionFactories: options.trustedExtensionFactories }
      : {}),
    ...(options.systemPromptAppendices
      ? { systemPromptAppendices: options.systemPromptAppendices }
      : {}),
    ...(options.visualizationDirectory
      ? { visualizationDirectory: options.visualizationDirectory }
      : {}),
    ...(options.chat ? { chat: options.chat } : {}),
  })
}

export async function createIsolatedPiProjectRuntime(input: {
  readonly operation: string
  readonly extensionIsolation: PiRuntimeExtensionIsolationInput
  readonly options: PiProjectRuntimeIsolationOptions
}) {
  const selections = runtimeExtensionSelections(input.extensionIsolation)
  return loadPiRuntimeWithExtensionFailureIsolation({
    operation: input.operation,
    extensionIsolation: input.extensionIsolation,
    load: async (enabledOpenWaggleExtensionPackagePaths) => {
      const enabledOpenWaggleExtensionResourceRoots = runtimeExtensionResourceRoots(
        selections,
        enabledOpenWaggleExtensionPackagePaths,
      )
      const runtime = await createPiProjectModelRuntime({
        projectPath: input.options.projectPath,
        modelReference: input.options.modelReference,
        ...(input.options.fallbackModelReference
          ? { fallbackModelReference: input.options.fallbackModelReference }
          : {}),
        compactionThresholdPercent:
          input.options.compactionThresholdPercent ?? DEFAULT_COMPACTION_THRESHOLD_PERCENT,
        ...(input.options.skillToggles ? { skillToggles: input.options.skillToggles } : {}),
        ...(input.options.skillAllowlist ? { skillAllowlist: input.options.skillAllowlist } : {}),
        ...(enabledOpenWaggleExtensionPackagePaths.length > 0
          ? { enabledOpenWaggleExtensionPackagePaths }
          : {}),
        ...(enabledOpenWaggleExtensionResourceRoots.length > 0
          ? { enabledOpenWaggleExtensionResourceRoots }
          : {}),
        ...(input.options.extensionFactories
          ? { extensionFactories: input.options.extensionFactories }
          : {}),
        ...(input.options.trustedExtensionFactories
          ? { trustedExtensionFactories: input.options.trustedExtensionFactories }
          : {}),
        ...(input.options.systemPromptAppendices
          ? { systemPromptAppendices: input.options.systemPromptAppendices }
          : {}),
        ...(input.options.visualizationDirectory
          ? { visualizationDirectory: input.options.visualizationDirectory }
          : {}),
        ...(input.options.chat ? { chat: input.options.chat } : {}),
      })
      return {
        runtime: rejectMatchingOpenWaggleExtensionLoadErrors({
          result: runtime,
          errors: getPiRuntimeExtensionLoadErrors(runtime.services),
          enabledOpenWaggleExtensionPackagePaths,
        }),
        enabledOpenWaggleExtensionPackagePaths,
      }
    },
  })
}

export async function loadPiRuntimeWithExtensionFailureIsolation<Result>(input: {
  readonly operation: string
  readonly extensionIsolation: PiRuntimeExtensionIsolationInput
  readonly load: (enabledOpenWaggleExtensionPackagePaths: readonly string[]) => Promise<Result>
}) {
  return loadWithRuntimeFailureIsolation({
    selections: runtimeExtensionSelections(input.extensionIsolation),
    load: input.load,
    recordFailure: (selection, error) =>
      recordRuntimeExtensionFailure({
        selection,
        error,
        operation: input.operation,
        recordOpenWaggleExtensionRuntimeFailure:
          input.extensionIsolation.recordOpenWaggleExtensionRuntimeFailure,
      }),
  })
}
