import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import type { HostMachineConnection } from '../host-machine-connection'
import { dispatchHostMachineRequest } from '../host-ui-machine-work-dispatcher'

const connection = fromPartial<HostMachineConnection>({ connectionId: 'connection-1' })

/** Every request here is refused before an area's operation needs a Host service. */
function runInHost<A>(effect: Effect.Effect<A, unknown, unknown>) {
  return Effect.runPromise(fromAny<Effect.Effect<A, unknown>, typeof effect>(effect))
}

function dispatch(caller: Parameters<typeof dispatchHostMachineRequest>[0]['caller']) {
  return runInHost(
    dispatchHostMachineRequest({
      caller,
      channel: 'test:no-such-channel',
      args: [],
      context: { connection, negotiatedRevision: 34 },
    }),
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
