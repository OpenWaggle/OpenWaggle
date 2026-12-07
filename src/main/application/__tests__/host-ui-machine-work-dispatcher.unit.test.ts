import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { WorkspaceFileService } from '../../ports/workspace-file-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import type { HostMachineConnection } from '../host-machine-connection'
import { dispatchHostMachineRequest } from '../host-ui-machine-work-dispatcher'
import { NoopTerminalEventSinkLayer, NoopTerminalServiceLayer } from './terminal-service-test-layer'

const connection = fromPartial<HostMachineConnection>({ connectionId: 'connection-1' })

/** The Host services machine work names; every request here is refused before it uses one. */
const unusedHostServices = Layer.mergeAll(
  Layer.succeed(WorkspaceFileService, fromPartial({})),
  Layer.succeed(WorkspaceProjectAuthorization, fromPartial({})),
  NoopTerminalServiceLayer,
  NoopTerminalEventSinkLayer,
)

function dispatch(caller: Parameters<typeof dispatchHostMachineRequest>[0]['caller']) {
  return Effect.runPromise(
    dispatchHostMachineRequest({
      caller,
      channel: 'test:no-such-channel',
      args: [],
      context: { connection, negotiatedRevision: 34 },
    }).pipe(Effect.provide(unusedHostServices)),
  )
}

describe('dispatchHostMachineRequest', () => {
  // Machine work acts on this computer's files, processes and credentials.
  it('refuses a caller other than the desktop app', async () => {
    await expect(dispatch({ callerId: 'local-user:cli' })).rejects.toThrow(
      /only available to the desktop app/,
    )
  })

  it('refuses the desktop caller id when it carries a profile authority', async () => {
    await expect(
      dispatch(
        fromPartial({
          callerId: 'gui:local-user',
          profileAuthority: { profileId: 'profile-1', profileName: 'reviewer' },
        }),
      ),
    ).rejects.toThrow(/only available to the desktop app/)
  })

  it('refuses a channel no area answers', async () => {
    await expect(dispatch({ callerId: 'gui:local-user' })).rejects.toThrow(
      /No Session Host operation answers "test:no-such-channel"/,
    )
  })
})
