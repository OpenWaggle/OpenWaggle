import { decodeUnknownOrThrow } from '@shared/schema'
import { agentLoopInteractionSchema } from '@shared/schemas/agent-loop-interaction-request'
import type { Settings } from '@shared/types/settings'
import { describe, expect, it } from 'vitest'
import {
  decodeLocalSessionCommandPayload,
  decodeLocalSessionCommandPayloadForRevision,
} from '../../../shared/schemas/local-session-protocol'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  LOCAL_SESSION_REVISION_40_CAPABILITIES,
  LOCAL_SESSION_REVISION_41_CAPABILITIES,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
  LOCAL_SESSION_USAGE_LIMIT_RESUME_REVISION,
} from '../../../shared/types/local-session-protocol-revisions'
import { supportedRevisionsForCommand } from '../local-session-client'
import { negotiateLocalSessionProtocol } from '../local-session-negotiation'

function respond(choice: 'try-again' | 'wait-for-reset') {
  return decodeLocalSessionCommandPayload({
    contract: 'session-control-v2',
    request: {
      contractVersion: 2,
      requestId: `respond-${choice}`,
      idempotencyKey: `idem-respond-${choice}`,
      command: {
        operation: 'request-respond',
        sessionId: 'session-1',
        runId: 'run-1',
        interactionId: 'pause-1',
        kind: 'confirm',
        response: { kind: 'confirm', accepted: true, usageLimit: { choice } },
      },
    },
  })
}

function settingsUpdate(patch: Partial<Settings>) {
  return decodeLocalSessionCommandPayload({
    contract: 'host-ui-v1',
    request: {
      contractVersion: 1,
      requestId: 'settings-update',
      channel: 'settings:update',
      args: [{ kind: 'value', value: patch }],
    },
  })
}

/**
 * Revision 41 lets a usage-limit pause try again and resume at its reset (#735, ADR 0092
 * amendment); revision 40 shipped in beta.58. A revision-40 Host decodes the answer and the
 * settings patch exactly and would refuse the new choice and key.
 */
describe('Local Session usage-limit resume revision (41)', () => {
  it('is the current revision, the only one supported, and advertises its capability', () => {
    expect(LOCAL_SESSION_USAGE_LIMIT_RESUME_REVISION).toBe(41)
    expect(LOCAL_SESSION_CURRENT_REVISION).toBe(41)
    expect(LOCAL_SESSION_SUPPORTED_REVISIONS).toEqual([41])
    expect(LOCAL_SESSION_REVISION_40_CAPABILITIES).not.toContain('sessions:usage-limit-resume-v1')
    expect(LOCAL_SESSION_REVISION_41_CAPABILITIES).toContain('sessions:usage-limit-resume-v1')
  })

  it('sends Try again now only to a revision-41 Host', () => {
    const command = respond('try-again')
    expect(supportedRevisionsForCommand(command)).toEqual([41])
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 40)).toThrow(/revision 41/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 41)).toEqual(command)
  })

  it('leaves Wait for reset to the revision that brought it', () => {
    expect(decodeLocalSessionCommandPayloadForRevision(respond('wait-for-reset'), 40)).toEqual(
      respond('wait-for-reset'),
    )
  })

  it('sends the resume switch only to a revision-41 Host, and other settings as before', () => {
    const command = settingsUpdate({ resumeAtUsageLimitReset: true })
    expect(() => decodeLocalSessionCommandPayloadForRevision(command, 40)).toThrow(/revision 41/)
    expect(decodeLocalSessionCommandPayloadForRevision(command, 41)).toEqual(command)
    const other = settingsUpdate({ compactionThresholdPercent: 80 })
    expect(decodeLocalSessionCommandPayloadForRevision(other, 40)).toEqual(other)
  })

  it('still decodes a stored beta.58 pause, which has no resume time', () => {
    const stored = {
      interactionId: 'pause-1',
      sessionId: 'session-1',
      runId: 'run-1',
      kind: 'confirm',
      source: 'pi-ui',
      createdAt: 1,
      title: 'Anthropic limit reached',
      message: 'Pick another model to continue on, wait for the reset, or stop the Run.',
      purpose: 'user-input',
      respondents: 'person',
      usageLimit: {
        limit: 'usage-limit-reached',
        provider: 'anthropic',
        providerName: 'Anthropic',
        model: 'anthropic/claude-opus-5-5',
        choices: [],
        resetsAt: 2,
      },
    }
    expect(decodeUnknownOrThrow(agentLoopInteractionSchema, stored)).toMatchObject({
      usageLimit: { resetsAt: 2 },
    })
  })

  it('refuses a revision-40 client at the handshake', () => {
    expect(
      negotiateLocalSessionProtocol(
        {
          protocol: 'openwaggle-local-session',
          supportedRevisions: [40],
          clientKind: 'gui',
          clientVersion: '1.0.0-beta.58',
        },
        'host',
      ),
    ).toMatchObject({ accepted: false, code: 'incompatible_protocol', supportedRevisions: [41] })
  })
})
