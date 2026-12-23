import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it } from 'vitest'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { clearExtensionContributionRegistryCacheForTests } from '../extension-contribution-registry-cache'
import { removeExtensionPackage } from '../extension-package-workflow-service'
import { clearTrustedMainExtensionActivationsForTests } from '../extension-trusted-main-activation-service'
import {
  makeLifecycle,
  makePackage,
  PROJECT_PATH,
} from './extension-contribution-registry-test-utils'
import {
  AGENT_ACTOR,
  approvedRemoveInput,
  makeWorkflowHarness,
  PROJECT_SCOPE,
} from './extension-package-workflow-test-utils'

// Review round 2, P2-2: `extensions:apply-package-remove` forgets Allows like an uninstall does.
describe('removing an extension package through the package workflow', () => {
  beforeEach(() => {
    clearExtensionContributionRegistryCacheForTests()
    clearTrustedMainExtensionActivationsForTests()
  })

  it('forgets the note link schemes the person allowed that package, and no other', async () => {
    const extensionPackage = makePackage({
      id: 'workflow-notebook',
      name: 'Workflow Notebook',
      scope: PROJECT_SCOPE,
      contributions: {},
    })
    const harness = makeWorkflowHarness({
      packages: [extensionPackage],
      lifecycle: makeLifecycle(extensionPackage),
    })
    const removedKey = `project:${PROJECT_PATH}:workflow-notebook`
    let settings: Settings = {
      ...DEFAULT_SETTINGS,
      extensionOpenUrlSchemesAllowed: {
        [removedKey]: ['obsidian'],
        'global:workflow-notebook': ['obsidian'],
      },
    }
    const settingsService = fromPartial<SettingsServiceShape>({
      get: () => Effect.sync(() => settings),
      update: (partial: Partial<Settings>) =>
        Effect.sync(() => {
          settings = { ...settings, ...partial }
        }),
    })

    await Effect.runPromise(
      removeExtensionPackage(
        approvedRemoveInput({
          extensionId: extensionPackage.id,
          scope: extensionPackage.scope,
          actor: AGENT_ACTOR,
          viewProjectPaths: [PROJECT_PATH],
        }),
      ).pipe(
        Effect.provideService(SettingsService, settingsService),
        Effect.provide(harness.layer),
      ),
    )

    expect(harness.getRemoves()).toHaveLength(1)
    expect(settings.extensionOpenUrlSchemesAllowed).toEqual({
      'global:workflow-notebook': ['obsidian'],
    })
  })
})
