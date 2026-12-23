import {
  ignoredOpenUrlSchemeMessage,
  partitionOpenUrlSchemes,
} from '@openwaggle/extension-sdk/internal/open-url-scheme'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { parseJsonUnknown, safeDecodeUnknown } from '@shared/schema'
import { openWaggleExtensionManifestSchema } from '@shared/schemas/extensions'
import { formatErrorMessage } from '@shared/utils/node-error'
import type { DiscoveredExtensionPackage, ExtensionDiagnostic } from '../../extensions/types'
import { readFileText } from '../platform-file-access'
import { failureMessage, isPlatformFailure } from '../../platform/platform-file-errors'

export interface LoadedManifestResult {
  readonly manifest: DiscoveredExtensionPackage['manifest']
  readonly rawManifest: string | null
  readonly diagnostics: readonly ExtensionDiagnostic[]
}

export async function loadExtensionManifest(manifestPath: string) {
  let rawManifest: string
  try {
    rawManifest = await readFileText(manifestPath)
  } catch (error) {
    if (isPlatformFailure(error, 'NotFound')) {
      const result: LoadedManifestResult = {
        manifest: null,
        rawManifest: null,
        diagnostics: [
          {
            severity: 'error',
            code: 'manifest-missing',
            message: `Missing ${OPENWAGGLE_EXTENSION.MANIFEST_FILE}.`,
            path: manifestPath,
          },
        ],
      }
      return result
    }
    const result: LoadedManifestResult = {
      manifest: null,
      rawManifest: null,
      diagnostics: [
        {
          severity: 'error',
          code: 'filesystem-error',
          message: `Failed to read manifest: ${failureMessage(error)}`,
          path: manifestPath,
        },
      ],
    }
    return result
  }

  let parsedManifest: unknown
  try {
    parsedManifest = parseJsonUnknown(rawManifest)
  } catch (error) {
    const result: LoadedManifestResult = {
      manifest: null,
      rawManifest,
      diagnostics: [
        {
          severity: 'error',
          code: 'manifest-json-invalid',
          message: `Invalid manifest JSON: ${formatErrorMessage(error)}`,
          path: manifestPath,
        },
      ],
    }
    return result
  }

  const decoded = safeDecodeUnknown(openWaggleExtensionManifestSchema, parsedManifest)
  if (!decoded.success) {
    const result: LoadedManifestResult = {
      manifest: null,
      rawManifest,
      diagnostics: decoded.issues.map((issue) => ({
        severity: 'error',
        code: 'manifest-schema-invalid',
        message: issue,
        path: manifestPath,
      })),
    }
    return result
  }

  const result: LoadedManifestResult = {
    manifest: decoded.data,
    rawManifest,
    diagnostics: ignoredOpenUrlSchemeDiagnostics(decoded.data, manifestPath),
  }
  return result
}

/**
 * A warning for each declared note link scheme OpenWaggle ignores (Q66): off the SDK's allow list,
 * or refused. The manifest stays valid, so a change to the list never stops an extension.
 */
function ignoredOpenUrlSchemeDiagnostics(
  manifest: NonNullable<DiscoveredExtensionPackage['manifest']>,
  manifestPath: string,
) {
  return partitionOpenUrlSchemes(manifest.openUrlSchemes ?? []).ignored.map(
    (ignored) =>
      ({
        severity: OPENWAGGLE_EXTENSION.DIAGNOSTIC.SEVERITY.WARNING,
        code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.OPEN_URL_SCHEME_IGNORED,
        message: `openUrlSchemes.${ignored.index}: ${ignoredOpenUrlSchemeMessage(ignored)}`,
        path: manifestPath,
      }) satisfies ExtensionDiagnostic,
  )
}
