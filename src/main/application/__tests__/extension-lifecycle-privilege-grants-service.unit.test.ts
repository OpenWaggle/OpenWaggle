import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { listExtensionPackagesView } from '../extension-manager-view-service'
import { makeExpectBrokerFailure } from './extension-capability-broker-assertions'
import {
  makeBrokerPackage,
  makeProjectInvocation,
  runBroker,
  TIMESTAMP,
} from './extension-capability-broker-test-utils'
import {
  makeContributionRegistryTestLayer,
  makePackage,
  PROJECT_PATH,
} from './extension-contribution-registry-test-utils'

/*
 * ADR 0096 removed privilege grants: installing an extension is trusting it. A privileged
 * extension runs with no grant record, and its manifest is still the limit on what it calls.
 */

const expectFailure = makeExpectBrokerFailure(TIMESTAMP)

describe('extension privileges without grants', () => {
  it('runs an extension that declares network access and app-window code with no grant record', async () => {
    const extensionPackage = makePackage({
      id: 'privileged-extension',
      name: 'Privileged Extension',
      scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath: PROJECT_PATH },
      capabilities: [{ id: 'sample.invoke' }],
      network: { origins: ['https://api.github.com'] },
      trusted: { renderer: 'dist/index.js' },
      contributions: { commands: [{ id: 'privileged.run', title: 'Run Privileged' }] },
    })

    const view = await Effect.runPromise(
      listExtensionPackagesView({ projectPaths: [PROJECT_PATH] }).pipe(
        Effect.provide(
          makeContributionRegistryTestLayer({ packages: [extensionPackage], lifecycles: [] }),
        ),
      ),
    )

    expect(view.packages[0]?.lifecycle).toMatchObject({ enabled: true, running: true })
    expect(view.packages[0]?.requirements?.privileges.map((privilege) => privilege.id)).toEqual([
      'sample.invoke',
      OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.NETWORK,
      OPENWAGGLE_EXTENSION.PRIVILEGE_GRANT.TRUSTED_RENDERER,
    ])
  })

  it('routes a declared capability with no lifecycle record and still refuses an undeclared one', async () => {
    const extensionPackage = makeBrokerPackage()
    const declared = await runBroker({
      invocation: makeProjectInvocation(),
      packages: [extensionPackage],
    })
    const undeclared = await runBroker({
      invocation: makeProjectInvocation({ capability: 'missing.capability' }),
      packages: [extensionPackage],
    })

    expect(declared.ok).toBe(true)
    expectFailure(undeclared, OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.UNDECLARED_CAPABILITY)
  })
})
