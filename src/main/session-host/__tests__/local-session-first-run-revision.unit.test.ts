import { decodeHostUiV1Request } from '@shared/schemas/host-ui-protocol'
import { requiredHostUiRevision } from '@shared/schemas/local-session-command-revision'
import {
  HOST_UI_CONTRACT_VERSION,
  HOST_UI_REVISION_36_FIRST_RUN_CHANNELS,
} from '@shared/types/host-ui-protocol'
import { LOCAL_SESSION_PENDING_REPORTS_REVISION } from '@shared/types/local-session-protocol-revisions'
import { describe, expect, it } from 'vitest'
import { isAdmittedWhileDraining } from '../local-session-drain-admission'

function hostUi(channel: (typeof HOST_UI_REVISION_36_FIRST_RUN_CHANNELS)[number]) {
  const request = decodeHostUiV1Request({
    contractVersion: HOST_UI_CONTRACT_VERSION,
    requestId: 'request-1',
    channel,
    args: [],
  })
  return { contract: 'host-ui-v1', request }
}

describe('the first-run checklist channels on the Local Session protocol', () => {
  it('need revision 36, so an older client never reaches them', () => {
    for (const channel of HOST_UI_REVISION_36_FIRST_RUN_CHANNELS) {
      expect([channel, requiredHostUiRevision({ channel, args: [] })]).toEqual([
        channel,
        LOCAL_SESSION_PENDING_REPORTS_REVISION,
      ])
    }
  })

  it('still probe Ollama while the Host drains, and write nothing then', () => {
    expect(isAdmittedWhileDraining(hostUi('first-run:detect-ollama'))).toBe(true)
    expect(isAdmittedWhileDraining(hostUi('first-run:connect-ollama'))).toBe(false)
    expect(isAdmittedWhileDraining(hostUi('first-run:prepare-sample-project'))).toBe(false)
  })
})
