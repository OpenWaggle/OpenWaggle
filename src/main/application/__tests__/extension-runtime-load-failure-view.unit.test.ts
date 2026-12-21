import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { describe, expect, it } from 'vitest'
import { packageToSummary } from '../extension-manager-view-model'
import { defaultExtensionLifecycleState } from '../../extensions/lifecycle-defaults'
import {
  applyRuntimeLoadFailureToLifecycle,
  currentLifecycleDiagnostics,
} from '../../extensions/runtime-load-failure'
import type { DiscoveredExtensionPackage } from '../../extensions/types'

const NOW = 1_798_761_600_000
const FAILED_HASH = 'failed-files'
const NEW_HASH = 'edited-files'

function extensionPackage(contentHash: string) {
  const result: DiscoveredExtensionPackage = {
    id: 'acme.notes',
    scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND },
    packagePath: '/extensions/acme.notes',
    manifestPath: `/extensions/acme.notes/${OPENWAGGLE_EXTENSION.MANIFEST_FILE}`,
    manifest: null,
    buildPlan: null,
    contentHash,
    sdkCompatibility: null,
    diagnostics: [],
  }
  return result
}

const buildWarning = {
  severity: 'warning',
  code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_FAILED,
  message: 'The last build printed a warning.',
} as const

/** The lifecycle after the files with FAILED_HASH failed to load. */
function failedLifecycle() {
  const failedPackage = extensionPackage(FAILED_HASH)
  return applyRuntimeLoadFailureToLifecycle({
    extensionPackage: failedPackage,
    lifecycle: {
      ...defaultExtensionLifecycleState(failedPackage, NOW),
      diagnostics: [buildWarning],
    },
    error: new Error('Cannot find module ./dist/main.js'),
    now: NOW,
  })
}

function summary(contentHash: string) {
  return packageToSummary({
    extensionPackage: extensionPackage(contentHash),
    lifecycle: failedLifecycle(),
    lifecycleAvailable: true,
    projectOverride: null,
    projectOverrides: [],
  })
}

describe('a recorded runtime load failure', () => {
  it('is reported while the files that failed are still there', () => {
    const lifecycle = failedLifecycle()

    expect(
      currentLifecycleDiagnostics({ extensionPackage: extensionPackage(FAILED_HASH), lifecycle }),
    ).toEqual([
      buildWarning,
      expect.objectContaining({
        code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_LOAD_FAILED,
        message: expect.stringContaining('Cannot find module ./dist/main.js'),
      }),
    ])
    expect(summary(FAILED_HASH).lifecycle).toMatchObject({
      loadFailed: true,
      diagnostics: [
        expect.objectContaining({ code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_FAILED }),
        expect.objectContaining({ code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_LOAD_FAILED }),
      ],
    })
  })

  it('is dropped once the files change, keeping the other diagnostics', () => {
    const lifecycle = failedLifecycle()

    expect(
      currentLifecycleDiagnostics({ extensionPackage: extensionPackage(NEW_HASH), lifecycle }),
    ).toEqual([buildWarning])
    expect(summary(NEW_HASH).lifecycle).toMatchObject({
      loadFailed: false,
      diagnostics: [
        expect.objectContaining({ code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_FAILED }),
      ],
    })
  })

  it('reports nothing for an extension with no lifecycle record', () => {
    expect(
      currentLifecycleDiagnostics({
        extensionPackage: extensionPackage(NEW_HASH),
        lifecycle: null,
      }),
    ).toEqual([])
  })
})
