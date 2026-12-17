import * as FileSystem from 'effect/FileSystem'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionDiagnostic, ExtensionDiagnosticCode } from '../../extensions/types'
import { sha256Hasher } from '../platform/hashing'
import { normalizeManifestRelativePath } from './content-hash-input'
import { updateHashWithOptionalFiles } from './optional-hash-files'
import { resolvePackageRelativePath, resolveSafePackageFilePath } from './package-relative-paths'
import { failureMessage, isPlatformFailure } from '../../platform/platform-file-errors'
import { runPlatformEffect } from '../../platform/platform-services'

export { resolveSafePackageFilePath } from './package-relative-paths'

export interface ContentHashResult {
  readonly contentHash: string | null
  readonly diagnostics: readonly ExtensionDiagnostic[]
}

export interface ContentHashInput {
  readonly builtArtifacts: readonly string[]
  readonly runtimeFiles: readonly string[]
  /** Hashed when present, without failing the package when missing (side panel SVG icons). */
  readonly optionalFiles?: readonly string[]
}

export interface BuildPlanHashInput {
  readonly sourceFiles: readonly string[]
  readonly buildCommand: string
}

interface ContentHashFileInput {
  readonly relativePath: string
  readonly label: string
  readonly missingCode: ExtensionDiagnosticCode
}

interface HashFileReadSuccess {
  readonly ok: true
  readonly file: ContentHashFileInput
  readonly content: Uint8Array
}

interface HashFileReadFailure {
  readonly ok: false
  readonly diagnostic: ExtensionDiagnostic
}

type HashFileReadResult = HashFileReadSuccess | HashFileReadFailure

export interface ValidateDeclaredFilesInput {
  readonly packagePath: string
  readonly relativePaths: readonly string[]
  readonly label: string
  readonly missingCode: ExtensionDiagnosticCode
}

async function validateDeclaredFile(input: ValidateDeclaredFilesInput, relativePath: string) {
  const candidatePath = resolvePackageRelativePath(input.packagePath, relativePath)
  if (!candidatePath) {
    return {
      severity: 'error',
      code: 'package-path-invalid',
      message: `Declared ${input.label} escapes the extension package root.`,
      path: relativePath,
    } satisfies ExtensionDiagnostic
  }

  try {
    const filePath = await resolveSafePackageFilePath(input.packagePath, relativePath)
    if (!filePath) {
      return {
        severity: 'error',
        code: 'package-path-invalid',
        message: `Declared ${input.label} resolves outside the extension package root.`,
        path: relativePath,
      } satisfies ExtensionDiagnostic
    }

    if (await fileExists(filePath)) {
      return null
    }
    return {
      severity: 'error',
      code: input.missingCode,
      message: `Declared ${input.label} does not exist.`,
      path: filePath,
    } satisfies ExtensionDiagnostic
  } catch (error) {
    return {
      severity: 'error',
      code: isPlatformFailure(error, 'NotFound') ? input.missingCode : 'filesystem-error',
      message: isPlatformFailure(error, 'NotFound')
        ? `Declared ${input.label} does not exist.`
        : `Failed to inspect declared ${input.label}: ${failureMessage(error)}`,
      path: candidatePath,
    } satisfies ExtensionDiagnostic
  }
}

async function fileExists(filePath: string) {
  try {
    const fileStat = await runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.stat(filePath)))
    return fileStat.type === 'File'
  } catch (error) {
    if (isPlatformFailure(error, 'NotFound')) {
      return false
    }
    throw error
  }
}

export async function validateDeclaredFiles(input: ValidateDeclaredFilesInput) {
  const results = await Promise.all(
    input.relativePaths.map((relativePath) => validateDeclaredFile(input, relativePath)),
  )
  return results.flatMap((diagnostic) => (diagnostic === null ? [] : [diagnostic]))
}

function contentHashFileLabel(missingCode: ExtensionDiagnosticCode) {
  return missingCode === 'runtime-file-missing'
    ? OPENWAGGLE_EXTENSION.LABELS.RUNTIME_FILE
    : OPENWAGGLE_EXTENSION.LABELS.BUILT_ARTIFACT
}

function contentHashFileInput(relativePath: string, missingCode: ExtensionDiagnosticCode) {
  return {
    relativePath,
    label: contentHashFileLabel(missingCode),
    missingCode,
  }
}

function getContentHashFileInputs(input: ContentHashInput) {
  const files: ContentHashFileInput[] = []

  for (const relativePath of input.builtArtifacts) {
    files.push(contentHashFileInput(relativePath, 'built-artifact-missing'))
  }
  for (const relativePath of input.runtimeFiles) {
    files.push(contentHashFileInput(relativePath, 'runtime-file-missing'))
  }

  return files
}

function preferHashFileInput(left: ContentHashFileInput, right: ContentHashFileInput) {
  return left.missingCode === 'runtime-file-missing' ? right : left
}

function uniqueSortedHashFileInputs(files: readonly ContentHashFileInput[]) {
  const byPath = new Map<string, ContentHashFileInput>()
  for (const file of files) {
    const normalizedRelativePath = normalizeManifestRelativePath(file.relativePath)
    const normalizedFile = { ...file, relativePath: normalizedRelativePath }
    const existing = byPath.get(normalizedRelativePath)
    byPath.set(
      normalizedRelativePath,
      existing ? preferHashFileInput(existing, normalizedFile) : normalizedFile,
    )
  }
  return [...byPath.values()].sort((left, right) =>
    left.relativePath.localeCompare(right.relativePath),
  )
}

async function readHashFile(packagePath: string, file: ContentHashFileInput) {
  const candidatePath = resolvePackageRelativePath(packagePath, file.relativePath)
  if (!candidatePath) {
    const result: HashFileReadResult = {
      ok: false,
      diagnostic: {
        severity: 'error',
        code: 'package-path-invalid',
        message: `Declared ${file.label} escapes the extension package root.`,
        path: file.relativePath,
      },
    }
    return result
  }

  try {
    const filePath = await resolveSafePackageFilePath(packagePath, file.relativePath)
    if (!filePath) {
      const result: HashFileReadResult = {
        ok: false,
        diagnostic: {
          severity: 'error',
          code: 'package-path-invalid',
          message: `Declared ${file.label} resolves outside the extension package root.`,
          path: file.relativePath,
        },
      }
      return result
    }

    const content = await runPlatformEffect(
      FileSystem.FileSystem.use((fs) => fs.readFile(filePath)),
    )
    const result: HashFileReadResult = { ok: true, file, content }
    return result
  } catch (error) {
    const result: HashFileReadResult = {
      ok: false,
      diagnostic: {
        severity: 'error',
        code: isPlatformFailure(error, 'NotFound') ? file.missingCode : 'filesystem-error',
        message: `Failed to hash ${file.label}: ${failureMessage(error)}`,
        path: candidatePath,
      },
    }
    return result
  }
}

export async function calculateContentHash(
  packagePath: string,
  rawManifest: string,
  input: ContentHashInput,
) {
  const hash = sha256Hasher()
  const diagnostics: ExtensionDiagnostic[] = []
  const { FIELD_SEPARATOR } = OPENWAGGLE_EXTENSION.HASH

  hash.update(OPENWAGGLE_EXTENSION.HASH.MANIFEST_LABEL)
  hash.update(FIELD_SEPARATOR)
  hash.update(rawManifest)
  hash.update(FIELD_SEPARATOR)

  const files = uniqueSortedHashFileInputs(getContentHashFileInputs(input))
  const fileReads = await Promise.all(files.map((file) => readHashFile(packagePath, file)))
  for (const fileRead of fileReads) {
    if (!fileRead.ok) {
      diagnostics.push(fileRead.diagnostic)
      continue
    }

    hash.update(OPENWAGGLE_EXTENSION.HASH.ARTIFACT_LABEL)
    hash.update(FIELD_SEPARATOR)
    hash.update(fileRead.file.relativePath)
    hash.update(FIELD_SEPARATOR)
    hash.update(fileRead.content)
    hash.update(FIELD_SEPARATOR)
  }
  await updateHashWithOptionalFiles(hash, packagePath, input.optionalFiles ?? [])

  const result: ContentHashResult = {
    contentHash: diagnostics.length === 0 ? hash.digest(OPENWAGGLE_EXTENSION.HASH.ENCODING) : null,
    diagnostics,
  }
  return result
}

export async function calculateBuildPlanHash(
  packagePath: string,
  rawManifest: string,
  input: BuildPlanHashInput,
) {
  const hash = sha256Hasher()
  const diagnostics: ExtensionDiagnostic[] = []
  const { FIELD_SEPARATOR } = OPENWAGGLE_EXTENSION.HASH

  hash.update(OPENWAGGLE_EXTENSION.HASH.BUILD_PLAN_LABEL)
  hash.update(FIELD_SEPARATOR)
  hash.update(OPENWAGGLE_EXTENSION.HASH.MANIFEST_LABEL)
  hash.update(FIELD_SEPARATOR)
  hash.update(rawManifest)
  hash.update(FIELD_SEPARATOR)
  hash.update(OPENWAGGLE_EXTENSION.HASH.BUILD_COMMAND_LABEL)
  hash.update(FIELD_SEPARATOR)
  hash.update(input.buildCommand)
  hash.update(FIELD_SEPARATOR)

  const sourceFiles = uniqueSortedHashFileInputs(
    input.sourceFiles.map((sourceFile) => ({
      ...contentHashFileInput(sourceFile, 'source-file-missing'),
      label: OPENWAGGLE_EXTENSION.LABELS.SOURCE_FILE,
    })),
  )
  const fileReads = await Promise.all(
    sourceFiles.map((sourceFile) => readHashFile(packagePath, sourceFile)),
  )
  for (const fileRead of fileReads) {
    if (!fileRead.ok) {
      diagnostics.push(fileRead.diagnostic)
      continue
    }

    hash.update(OPENWAGGLE_EXTENSION.HASH.SOURCE_LABEL)
    hash.update(FIELD_SEPARATOR)
    hash.update(fileRead.file.relativePath)
    hash.update(FIELD_SEPARATOR)
    hash.update(fileRead.content)
    hash.update(FIELD_SEPARATOR)
  }

  const result: ContentHashResult = {
    contentHash: diagnostics.length === 0 ? hash.digest(OPENWAGGLE_EXTENSION.HASH.ENCODING) : null,
    diagnostics,
  }
  return result
}
