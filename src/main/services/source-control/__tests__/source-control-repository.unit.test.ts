import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { describe, expect, it } from 'vitest'
import { resolveSourceControlRepository } from '../change-request-provider'
import { createSerialSourceControlSettingsAccess } from '../source-control-settings-patch'
import { offlineResolutionDeps, PROJECT_PATH, WORKING_PATH } from './source-control-test-deps'

/*
 * TanStack Source has no CLI adapter, so the provider read answered null for a Source project:
 * Work on this found no remote and creating from the Session Summary found no provider (#702
 * PR 5). The repository read answers its repository and remote all the same.
 */

const access = createSerialSourceControlSettingsAccess({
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

function sourceProject(url: string) {
  return {
    projectPath: PROJECT_PATH,
    deps: offlineResolutionDeps({
      readPrimaryRemote: async () => ({ name: 'source', url }),
    }),
  }
}

describe('resolveSourceControlRepository', () => {
  // change-request-work-on.ts read the remote through resolveSourceControlProvider, null here.
  it('answers a TanStack Source repository and its remote, with no CLI adapter', async () => {
    const options = sourceProject('https://source.tanstack.com/@acme/app.git')

    expect(await resolveSourceControlRepository(WORKING_PATH, access, options)).toEqual({
      repository: {
        provider: 'tanstack-source',
        host: 'source.tanstack.com',
        owner: 'acme',
        repository: 'app',
      },
      info: { id: 'tanstack-source', host: 'source.tanstack.com' },
      remoteName: 'source',
      remoteUrl: 'https://source.tanstack.com/@acme/app.git',
      webUrl: 'https://source.tanstack.com/@acme/app',
      provider: null,
    })
  })

  it('answers null for a remote no provider is decided for', async () => {
    const options = sourceProject('https://git.example.test/acme/app.git')

    expect(await resolveSourceControlRepository(WORKING_PATH, access, options)).toBeNull()
  })
})
