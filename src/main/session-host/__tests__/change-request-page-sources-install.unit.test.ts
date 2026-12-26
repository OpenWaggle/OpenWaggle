import { fromPartial } from '@total-typescript/shoehorn'
import type { Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { SettingsStoreReadError } from '../../errors'
import { SessionRepository } from '../../ports/session-repository'
import { SettingsService } from '../../services/settings-service'
import {
  changeRequestProjectPaths,
  installChangeRequestPageSources,
} from '../change-request-page-sources'

/*
 * The page's projects read Settings through SettingsService (#743 review 1b): the file imported
 * store/settings, the one session-host file with that static edge into the CLI's graph.
 */

vi.mock('../../services/source-control/change-request-service-runtime', () => ({
  changeRequestService: () => ({ onAnyChange: () => () => undefined }),
}))

function pathsWith(settings: Effect.Effect<Settings, SettingsStoreReadError>) {
  const layer = Layer.mergeAll(
    Layer.succeed(SessionRepository, {
      ...fromPartial<SessionRepository['Service']>({}),
      listProjectPage: () => Effect.succeed({ paths: ['/code/site'] }),
    }),
    Layer.succeed(SettingsService, {
      ...fromPartial<SettingsService['Service']>({}),
      get: () => settings,
    }),
  )
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        yield* installChangeRequestPageSources
        const read = changeRequestProjectPaths()
        return read === null ? null : yield* Effect.promise(read)
      }),
    ).pipe(Effect.provide(layer)),
  )
}

describe("the Pull requests page's projects", () => {
  it('read the open and recent projects through SettingsService', async () => {
    const paths = await pathsWith(
      Effect.succeed(
        fromPartial<Settings>({ projectPath: '/code/app', recentProjects: ['/code/api'] }),
      ),
    )

    expect(paths).toEqual(['/code/app', '/code/api', '/code/site'])
  })

  it("keep the Sessions' projects when Settings cannot be read", async () => {
    const paths = await pathsWith(
      Effect.fail(new SettingsStoreReadError({ operation: 'decode', message: 'locked' })),
    )

    expect(paths).toEqual(['/code/site'])
  })
})
