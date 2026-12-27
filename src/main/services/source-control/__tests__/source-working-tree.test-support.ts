import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { createSerialSourceControlSettingsAccess } from '../source-control-settings-patch'
import { offlineResolutionDeps } from './source-control-test-deps'

/*
 * A working tree whose primary remote is on TanStack Source, resolved by the real resolver
 * offline. A test mocks `live-resolution-deps` and `source-control-runtime` to answer
 * {@link sourceResolutionDeps} and {@link sourceSettingsAccess} through a hoisted holder (this
 * module imports the resolver, which imports the mocked modules, so a mock factory cannot import
 * it), so `openWorkingTreeSourceControl` resolves it as the Host would.
 */

export const SOURCE_REMOTE = { name: 'origin', url: 'https://source.tanstack.com/@acme/app.git' }
export const SOURCE_REPOSITORY: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.tanstack.com',
  owner: 'acme',
  repository: 'app',
}
export const SOURCE_PULL_7 = 'https://source.tanstack.com/@acme/app/pull/7'

/** The resolution a mocked `createLiveSourceControlResolutionDeps` answers. */
export function sourceResolutionDeps() {
  return offlineResolutionDeps({ readPrimaryRemote: async () => SOURCE_REMOTE })
}

/** The settings a mocked `sourceControlSettingsAccess` answers: no choices of the person's. */
export function sourceSettingsAccess() {
  return createSerialSourceControlSettingsAccess({
    read: async () => ({
      changeRequestOpenDestination: DEFAULT_SETTINGS.changeRequestOpenDestination,
      changeRequestOpenDestinationByProject: {},
      sourceControlHostProviders: {},
      sourceControlDetectedHostProviders: {},
      sourceControlRepositoryAccounts: {},
      sourceControlChangeRequestRepositories: {},
      sourceControlProjectDeclarations: {},
    }),
    update: async () => undefined,
  })
}
