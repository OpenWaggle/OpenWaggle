import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionDocsTopicDeclaration } from '@shared/schemas/extensions'
import type { DocsDiscoveryDiagnostic, ExtensionDocsTopicSummary } from '@shared/types/docs'
import type { ExtensionPackageScopeView } from '@shared/types/extensions'
import * as Effect from 'effect/Effect'
import { isExtensionTurnedOn } from '../extensions/runtime-eligibility'
import type {
  DiscoveredExtensionPackage,
  ExtensionLifecycleState,
  ExtensionPackageScope,
} from '../extensions/types'
import { isPathInside } from '../utils/paths'
import { sha256 } from '../adapters/platform/hashing'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { withFileSystem } from '../platform/platform-file-errors'

const HASH_ENCODING = 'hex'
const EXTENSION_DOC_TOPIC_PREFIX = 'extension:'

export interface ExtensionPackageWithLifecycle {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly lifecycle: ExtensionLifecycleState | null
  /** False when the lifecycle record could not be read. */
  readonly lifecycleAvailable: boolean
  readonly diagnostics: readonly DocsDiscoveryDiagnostic[]
}

interface ExtensionDocFileLookup {
  readonly path: string
  readonly contentHash: string | null
  readonly diagnostics: readonly DocsDiscoveryDiagnostic[]
}

export function packageLoadDiagnostic(input: {
  readonly operation: string
  readonly error: unknown
  readonly path?: string
}) {
  return {
    severity: 'error',
    code: 'extension-docs-discovery-failed',
    message: `${input.operation}: ${input.error instanceof Error ? input.error.message : String(input.error)}`,
    ...(input.path !== undefined ? { path: input.path } : {}),
  } satisfies DocsDiscoveryDiagnostic
}

function scopeToView(scope: ExtensionPackageScope) {
  if (scope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND) {
    return {
      kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND,
      label: 'Global',
    } satisfies ExtensionPackageScopeView
  }
  return {
    kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
    label: 'Project',
    projectPath: scope.projectPath,
  } satisfies ExtensionPackageScopeView
}

/*
 * The provenance keeps the SDK's `trust` field, which ADR 0095 reduced to whether the lifecycle
 * could be read: an installed extension is trusted by installing it, and a found extension with
 * no lifecycle record is on.
 */
function extensionTrustState(input: ExtensionPackageWithLifecycle) {
  return input.lifecycleAvailable ? ('trusted' as const) : ('unknown' as const)
}

function extensionLifecycleState(input: ExtensionPackageWithLifecycle) {
  if (!input.lifecycleAvailable) {
    return 'unavailable' as const
  }
  return isExtensionTurnedOn(input.lifecycle) ? ('enabled' as const) : ('disabled' as const)
}

function invalidDocPath(input: {
  readonly candidatePath: string
  readonly relativePath: string
  readonly message: string
}) {
  return {
    path: input.candidatePath,
    contentHash: null,
    diagnostics: [
      {
        severity: 'error',
        code: 'extension-doc-path-invalid',
        message: input.message,
        path: input.relativePath,
      },
    ],
  } satisfies ExtensionDocFileLookup
}

async function getExtensionDocFile(input: {
  readonly packagePath: string
  readonly relativePath: string
}) {
  const path = platformPath()
  const resolvedPackagePath = path.resolve(input.packagePath)
  const candidatePath = path.resolve(input.packagePath, input.relativePath)
  if (!isPathInside(resolvedPackagePath, candidatePath)) {
    return invalidDocPath({
      candidatePath,
      relativePath: input.relativePath,
      message: 'Declared extension doc path escapes the extension package root.',
    })
  }

  try {
    const [realPackagePath, realCandidatePath] = await runPlatformEffect(
      Effect.all([realPathAsStored(input.packagePath), realPathAsStored(candidatePath)], {
        concurrency: 'unbounded',
      }),
    )
    if (!isPathInside(realPackagePath, realCandidatePath)) {
      return invalidDocPath({
        candidatePath,
        relativePath: input.relativePath,
        message: 'Declared extension doc path resolves outside the extension package root.',
      })
    }

    const content = await withFileSystem((fs) => fs.readFile(realCandidatePath))
    const lookup: ExtensionDocFileLookup = {
      path: realCandidatePath,
      contentHash: sha256(content, HASH_ENCODING),
      diagnostics: [],
    }
    return lookup
  } catch (error) {
    const lookup: ExtensionDocFileLookup = {
      path: candidatePath,
      contentHash: null,
      diagnostics: [
        {
          severity: 'error',
          code: 'extension-doc-read-failed',
          message: `Failed to inspect declared extension doc: ${error instanceof Error ? error.message : String(error)}`,
          path: input.relativePath,
        },
      ],
    }
    return lookup
  }
}

function extensionDocTopicId(extensionId: string, localTopic: string) {
  return `${EXTENSION_DOC_TOPIC_PREFIX}${extensionId}/${localTopic}`
}

function topicFromExtensionDoc(input: {
  readonly owner: ExtensionPackageWithLifecycle
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly declaration: ExtensionDocsTopicDeclaration
  readonly file: ExtensionDocFileLookup
  readonly lifecycleDiagnostics: readonly DocsDiscoveryDiagnostic[]
}) {
  const manifest = input.extensionPackage.manifest
  const summary: ExtensionDocsTopicSummary = {
    topic: extensionDocTopicId(input.extensionPackage.id, input.declaration.id),
    localTopic: input.declaration.id,
    title: input.declaration.title,
    ...(input.declaration.description !== undefined
      ? { description: input.declaration.description }
      : {}),
    path: input.file.path,
    aliases: input.declaration.aliases ?? [],
    keywords: input.declaration.keywords ?? [],
    contentHash: input.file.contentHash,
    provenance: {
      extensionId: input.extensionPackage.id,
      extensionName: manifest?.name ?? null,
      extensionVersion: manifest?.version ?? null,
      scope: scopeToView(input.extensionPackage.scope),
      packagePath: input.extensionPackage.packagePath,
      manifestPath: input.extensionPackage.manifestPath,
      path: input.file.path,
      packageContentHash: input.extensionPackage.contentHash,
      trust: extensionTrustState(input.owner),
      lifecycle: extensionLifecycleState(input.owner),
    },
    diagnostics: [...input.lifecycleDiagnostics, ...input.file.diagnostics],
  }
  return summary
}

export function extensionPackageDocs(input: ExtensionPackageWithLifecycle) {
  const declarations = input.extensionPackage.manifest?.docs?.topics ?? []
  return Effect.forEach(declarations, (declaration) =>
    Effect.promise(() =>
      getExtensionDocFile({
        packagePath: input.extensionPackage.packagePath,
        relativePath: declaration.path,
      }),
    ).pipe(
      Effect.map((file) =>
        topicFromExtensionDoc({
          owner: input,
          extensionPackage: input.extensionPackage,
          declaration,
          file,
          lifecycleDiagnostics: input.diagnostics,
        }),
      ),
    ),
  )
}

export function compareExtensionTopics(
  left: ExtensionDocsTopicSummary,
  right: ExtensionDocsTopicSummary,
) {
  return left.topic.localeCompare(right.topic)
}
