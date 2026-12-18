import * as Effect from 'effect/Effect'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { OpenWaggleExtensionManifest } from '@shared/schemas/extensions'
import { getSafeChildEnv } from '../../env'
import type { ExtensionDiagnostic } from '../../extensions/types'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { isExecutablePath } from '../platform-file-access'
import { pathListDelimiter } from '../platform/platform-info'
import { validateDeclaredFiles } from './package-files'

const WINDOWS_EXECUTABLE_EXTENSIONS = ['.EXE', '.CMD', '.BAT', '.COM'] as const

type RuntimeRequirement = NonNullable<OpenWaggleExtensionManifest['runtimeRequirements']>[number]

export interface DiagnoseRuntimeRequirementsInput {
  readonly packagePath: string
  readonly manifest: OpenWaggleExtensionManifest
}

function runtimeRequirementBinary(requirement: RuntimeRequirement) {
  return requirement.binary ?? null
}

function runtimeRequirementCommand(requirement: RuntimeRequirement) {
  return requirement.command ?? null
}

function pathDirectories() {
  return getSafeChildEnv()
    .PATH.split(pathListDelimiter())
    .filter((entry) => entry.length > 0)
}

function executableCandidates(binary: string) {
  const path = platformPath()
  const directories = pathDirectories()
  if (process.platform !== 'win32') {
    return directories.map((directory) => path.join(directory, binary))
  }

  const extension = path.extname(binary)
  const executableNames =
    extension.length > 0
      ? [binary]
      : [binary, ...WINDOWS_EXECUTABLE_EXTENSIONS.map((suffix) => `${binary}${suffix}`)]
  return directories.flatMap((directory) =>
    executableNames.map((executableName) => path.join(directory, executableName)),
  )
}

async function isBinaryAvailable(binary: string) {
  const availability = await runPlatformEffect(
    Effect.forEach(executableCandidates(binary), isExecutablePath, { concurrency: 'unbounded' }),
  )
  return availability.some(Boolean)
}

function missingRuntimeRequirementDiagnostic(requirement: RuntimeRequirement, binary: string) {
  return {
    severity: OPENWAGGLE_EXTENSION.DIAGNOSTIC.SEVERITY.ERROR,
    code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_REQUIREMENT_MISSING,
    message: `Missing runtime requirement "${requirement.label}". Install "${binary}" and ensure it is available on PATH before trusting or enabling this extension. OpenWaggle does not install system binaries automatically.`,
  } satisfies ExtensionDiagnostic
}

function runtimeRequirementCommandPaths(manifest: OpenWaggleExtensionManifest) {
  const commands: string[] = []
  for (const requirement of manifest.runtimeRequirements ?? []) {
    const command = runtimeRequirementCommand(requirement)
    if (command !== null) {
      commands.push(command)
    }
  }
  return commands
}

function diagnosePackageRuntimeRequirementCommands(input: DiagnoseRuntimeRequirementsInput) {
  return validateDeclaredFiles({
    packagePath: input.packagePath,
    relativePaths: runtimeRequirementCommandPaths(input.manifest),
    label: 'runtime requirement command',
    missingCode: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_REQUIREMENT_MISSING,
  })
}

async function diagnoseRuntimeRequirementBinaries(manifest: OpenWaggleExtensionManifest) {
  const results = await Promise.all(
    (manifest.runtimeRequirements ?? []).map(async (requirement) => {
      const binary = runtimeRequirementBinary(requirement)
      if (binary === null || (await isBinaryAvailable(binary))) {
        return null
      }
      return missingRuntimeRequirementDiagnostic(requirement, binary)
    }),
  )
  return results.flatMap((diagnostic) => (diagnostic === null ? [] : [diagnostic]))
}

export async function diagnoseRuntimeRequirements(input: DiagnoseRuntimeRequirementsInput) {
  const [binaryDiagnostics, commandDiagnostics] = await Promise.all([
    diagnoseRuntimeRequirementBinaries(input.manifest),
    diagnosePackageRuntimeRequirementCommands(input),
  ])
  return [...binaryDiagnostics, ...commandDiagnostics] satisfies readonly ExtensionDiagnostic[]
}
