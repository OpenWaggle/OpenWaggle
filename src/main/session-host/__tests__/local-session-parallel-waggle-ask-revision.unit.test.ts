import { describe, expect, it } from 'vitest'
import { requiredHostUiRevision } from '../../../shared/schemas/local-session-command-revision'
import { decodeLocalSessionCommandPayload } from '../../../shared/schemas/local-session-protocol'
import { decodeLocalSessionCommandPayloadForRevision } from '../../../shared/schemas/local-session-protocol'
import { HOST_BACKED_GUI_CHANNELS } from '../../../shared/types/host-ui-protocol'
import {
  HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS,
  HOST_UI_REVISION_40_PARALLEL_WAGGLE_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_40_PARALLEL_WAGGLE_SETTLING_CHANNELS,
} from '../../../shared/types/host-ui-revision-40'
import { isReadOnlyHostUiInvocation } from '../../application/host-ui-read-only-invocation'
import { isAdmittedWhileDraining } from '../local-session-drain-admission'

function hostUi(channel: string, args: readonly unknown[] = []) {
  return decodeLocalSessionCommandPayload({
    contract: 'host-ui-v1',
    request: {
      contractVersion: 1,
      requestId: `request-${channel}`,
      channel,
      args: args.map((value) => ({ kind: 'value', value })),
    },
  })
}

/*
 * Ask other models and the default Lineup (Parallel Waggle v1.1) are Host UI channels of revision
 * 40, which shipped in 1.0.0-beta.58: a revision-39 Host does not know them.
 */
describe('Ask other models and default Lineup channels (revision 40)', () => {
  it('declares four channels, each Host-backed and each needing revision 40', () => {
    expect(HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS).toEqual([
      'parallel-waggle:ask-other-models',
      'parallel-waggle:get-default-lineups',
      'parallel-waggle:set-default-lineup',
      'parallel-waggle:list-held-sessions',
    ])
    for (const channel of HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS) {
      expect(HOST_BACKED_GUI_CHANNELS).toContain(channel)
      expect(requiredHostUiRevision({ channel, args: [] })).toBe(40)
    }
  })

  it.each(HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS)(
    'refuses %s from a revision-39 client',
    (channel) => {
      const command = hostUi(channel)
      expect(() => decodeLocalSessionCommandPayloadForRevision(command, 39)).toThrow(/revision 40/)
      expect(decodeLocalSessionCommandPayloadForRevision(command, 40)).toEqual(command)
    },
  )

  it('answers the read, and a settling write, while the Host drains, but not Ask', () => {
    for (const channel of HOST_UI_REVISION_40_PARALLEL_WAGGLE_READ_ONLY_CHANNELS) {
      expect(isReadOnlyHostUiInvocation(channel, [])).toBe(true)
      expect(isAdmittedWhileDraining(hostUi(channel))).toBe(true)
    }
    for (const channel of HOST_UI_REVISION_40_PARALLEL_WAGGLE_SETTLING_CHANNELS) {
      expect(isAdmittedWhileDraining(hostUi(channel))).toBe(true)
    }
    // Ask forks Sessions and starts Runs, as the other group commands do.
    expect(isAdmittedWhileDraining(hostUi('parallel-waggle:ask-other-models'))).toBe(false)
    expect(isReadOnlyHostUiInvocation('parallel-waggle:ask-other-models', [])).toBe(false)
    expect(isReadOnlyHostUiInvocation('parallel-waggle:set-default-lineup', [])).toBe(false)
  })
})
