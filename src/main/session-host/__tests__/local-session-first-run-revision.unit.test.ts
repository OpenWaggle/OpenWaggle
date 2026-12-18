import { decodeHostUiV1Request } from '@shared/schemas/host-ui-protocol'
import { requiredHostUiRevision } from '@shared/schemas/local-session-command-revision'
import {
  HOST_UI_CONTRACT_VERSION,
  HOST_UI_REVISION_37_FIRST_RUN_CHANNELS,
  HOST_UI_REVISION_37_REQUIRED_CHANNELS,
} from '@shared/types/host-ui-protocol'
import {
  LOCAL_SESSION_CAPABILITIES,
  LOCAL_SESSION_FIRST_RUN_REVISION,
  LOCAL_SESSION_REVISION_36_CAPABILITIES,
} from '@shared/types/local-session-protocol-revisions'
import { describe, expect, it } from 'vitest'
import { isAdmittedWhileDraining } from '../local-session-drain-admission'

function hostUi(channel: (typeof HOST_UI_REVISION_37_REQUIRED_CHANNELS)[number]) {
  const request = decodeHostUiV1Request({
    contractVersion: HOST_UI_CONTRACT_VERSION,
    requestId: 'request-1',
    channel,
    args: [],
  })
  return { contract: 'host-ui-v1', request }
}

/*
 * Revision 36 shipped in beta.55 without the first-run dialog's channels, so a revision-36 Host
 * would refuse them as unknown: they take revision 37, and so does finding other tools' Agent
 * definitions for its "Bring your setup" page.
 */
describe('the first-run dialog channels on the Local Session protocol (revision 37)', () => {
  it('need revision 37, so a beta.55 Host never receives them', () => {
    expect(LOCAL_SESSION_FIRST_RUN_REVISION).toBe(37)
    for (const channel of HOST_UI_REVISION_37_FIRST_RUN_CHANNELS) {
      expect([channel, requiredHostUiRevision({ channel, args: [] })]).toEqual([channel, 37])
    }
  })

  it('leave pending reports on revision 36, where beta.55 shipped them', () => {
    expect(requiredHostUiRevision({ channel: 'sessions:list-pending-reports', args: [] })).toBe(36)
  })

  it('advertise their capability only from revision 37', () => {
    expect(LOCAL_SESSION_CAPABILITIES).toContain('host-ui:first-run-v1')
    expect(LOCAL_SESSION_REVISION_36_CAPABILITIES).not.toContain('host-ui:first-run-v1')
  })

  it('still probe Ollama while the Host drains, and write nothing then', () => {
    expect(isAdmittedWhileDraining(hostUi('first-run:detect-ollama'))).toBe(true)
    expect(isAdmittedWhileDraining(hostUi('first-run:connect-ollama'))).toBe(false)
    expect(isAdmittedWhileDraining(hostUi('first-run:prepare-sample-project'))).toBe(false)
    // Planning the Agent definitions it finds loads Pi's model catalog.
    expect(isAdmittedWhileDraining(hostUi('agent-definitions:discover-imports'))).toBe(false)
  })

  it('carry finding other tools’ Agent definitions, which a beta.55 Host does not know', () => {
    expect(HOST_UI_REVISION_37_REQUIRED_CHANNELS).toContain('agent-definitions:discover-imports')
    expect(
      requiredHostUiRevision({ channel: 'agent-definitions:discover-imports', args: [] }),
    ).toBe(LOCAL_SESSION_FIRST_RUN_REVISION)
  })
})
