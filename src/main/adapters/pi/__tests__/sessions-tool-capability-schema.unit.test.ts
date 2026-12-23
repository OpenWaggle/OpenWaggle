import type { SessionCapability } from '@shared/types/session-capability'
import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import {
  assertSessionsToolActionPermitted,
  sessionsToolActionPermission,
  sessionsToolSchemaForCapabilities,
  sessionsToolSchemaForGrant,
} from '../sessions-tool-capability-schema'

// The schema carries TypeBox symbols; serialize to a plain object to inspect its shape.
function exposedActions(schema: unknown) {
  const plain = fromAny<{ properties?: { action?: { enum?: readonly unknown[] } } }, unknown>(
    structuredClone(schema),
  )
  return (plain.properties?.action?.enum ?? []).flatMap((candidate) =>
    typeof candidate === 'string' ? [candidate] : [],
  )
}

describe('Hive tool capability schema', () => {
  it('never exposes a root-level anyOf union (issue #218: providers drop arguments)', () => {
    const schema = sessionsToolSchemaForCapabilities({
      capabilities: ['sessions:read', 'sessions:spawn', 'sessions:discover'],
      modelMultiAgentEnabled: true,
    })

    const shape = fromAny<
      { type?: string; anyOf?: unknown[]; properties?: { action?: unknown } },
      unknown
    >(structuredClone(schema))

    expect(shape.type).toBe('object')
    expect(shape.anyOf).toBeUndefined()
    expect(shape.properties?.action).toBeDefined()
  })

  it('removes operations the current Session grant does not carry', () => {
    const actions = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:read', 'delegations:contribute'],
        modelMultiAgentEnabled: true,
      }),
    )

    expect(actions).toContain('read')
    expect(actions).toContain('delegation_submit')
    expect(actions).toContain('delegation_claim')
    expect(actions).toContain('agent_definitions_search')
    expect(actions).not.toContain('spawn')
    expect(actions).not.toContain('launch')
    expect(actions).not.toContain('steer')
    expect(actions).not.toContain('delegation_accept')
    expect(actions).not.toContain('queue_list')
    expect(actions).not.toContain('export')
    expect(actions).not.toContain('export_create')
    expect(actions).not.toContain('exports_wait')
  })

  it('exposes the worktree actions by discover and organize', () => {
    const discover = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:discover'],
        modelMultiAgentEnabled: true,
      }),
    )
    expect(discover).toContain('worktrees_list')
    expect(discover).not.toContain('worktree_remove')
    expect(discover).not.toContain('worktree_recreate')

    const organize = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:organize'],
        modelMultiAgentEnabled: true,
      }),
    )
    expect(organize).toContain('worktree_remove')
    expect(organize).toContain('worktree_recreate')
    expect(organize).not.toContain('worktrees_list')
  })

  it('exposes export only with both export and transcript read capabilities', () => {
    const actions = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:read', 'sessions:export'],
        modelMultiAgentEnabled: true,
      }),
    )

    expect(actions).toContain('export')
    expect(actions).toContain('export_create')
    expect(actions).toContain('export_cancel')
    expect(actions).toContain('exports_list')
    expect(actions).toContain('exports_read')
    expect(actions).toContain('exports_wait')

    const exportOnly = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:export'],
        modelMultiAgentEnabled: true,
      }),
    )
    expect(exportOnly).toContain('export_cancel')
    expect(exportOnly).not.toContain('exports_list')
    expect(exportOnly).not.toContain('exports_read')
    expect(exportOnly).not.toContain('exports_wait')
  })

  it('offers no queue authorization repair: a Follow-up carries no authorization override', () => {
    const withAuthorization = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:queue', 'sessions:authorization'],
        modelMultiAgentEnabled: true,
      }),
    )
    expect(withAuthorization).toContain('queue_pause')
    expect(withAuthorization).not.toContain('queue_update_authorization')
  })

  it('removes model spawning without disabling unrelated Session operations', () => {
    const actions = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:create', 'sessions:start', 'sessions:spawn', 'sessions:discover'],
        modelMultiAgentEnabled: false,
      }),
    )

    expect(actions).not.toContain('spawn')
    expect(actions).not.toContain('launch')
    expect(actions).toContain('create')
    expect(actions).toContain('list')
    expect(actions).toContain('search')
  })

  it('exposes individual and descendant interruption under the same narrow capability', () => {
    const actions = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:interrupt'],
        modelMultiAgentEnabled: true,
      }),
    )

    expect(actions).toContain('interrupt')
    expect(actions).toContain('interrupt_descendants')
  })

  it('keeps response and approval actions behind separate grants', () => {
    const responder = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:read', 'sessions:respond'],
        modelMultiAgentEnabled: true,
      }),
    )
    const approver = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:read', 'sessions:approve'],
        modelMultiAgentEnabled: true,
      }),
    )

    expect(responder).toContain('requests_list')
    expect(responder).toContain('request_respond')
    expect(responder).not.toContain('approval_respond')
    expect(approver).toContain('approval_respond')
    expect(approver).not.toContain('request_respond')
  })

  it('requires the complete capability set for compound Run controls', () => {
    const partial = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:start', 'sessions:queue'],
        modelMultiAgentEnabled: true,
      }),
    )
    const complete = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: [
          'sessions:message',
          'sessions:interrupt',
          'sessions:queue',
          'sessions:steer',
        ],
        modelMultiAgentEnabled: true,
      }),
    )
    const startAndInterrupt = exposedActions(
      sessionsToolSchemaForCapabilities({
        capabilities: ['sessions:start', 'sessions:interrupt'],
        modelMultiAgentEnabled: true,
      }),
    )

    expect(partial).toContain('start')
    expect(partial).not.toContain('replace')
    expect(partial).not.toContain('promote')
    expect(startAndInterrupt).not.toContain('replace')
    expect(complete).toContain('replace')
    expect(complete).toContain('promote')
  })
})

describe('Hive tool Parallel Waggle actions by capability', () => {
  const WAGGLE_ACTIONS = [
    'waggle_run',
    'waggle_fuse',
    'waggle_wait',
    'waggle_read',
    'waggle_list',
    'waggle_keep',
    'waggle_archive',
    'waggle_rename',
    'waggle_retry',
  ] as const

  function waggleActionsFor(capabilities: readonly SessionCapability[]) {
    return exposedActions(
      sessionsToolSchemaForCapabilities({ capabilities, modelMultiAgentEnabled: true }),
    )
      .filter((action) => action.startsWith('waggle_'))
      .toSorted()
  }

  it('offers all of them to a Session without a derived grant', () => {
    const everything = exposedActions(
      sessionsToolSchemaForGrant({ capabilities: undefined, modelMultiAgentEnabled: true }),
    )
    expect(everything.filter((action) => action.startsWith('waggle_')).toSorted()).toEqual(
      WAGGLE_ACTIONS.toSorted(),
    )
  })

  it('offers a Worker’s grant only what its own capabilities allow', () => {
    expect(waggleActionsFor(['sessions:discover', 'sessions:spawn', 'sessions:message'])).toEqual([
      'waggle_list',
      'waggle_retry',
    ])
    expect(waggleActionsFor(['sessions:spawn', 'sessions:steer'])).toEqual([])
  })

  it.each([
    [
      ['sessions:create', 'sessions:start'],
      ['waggle_run', 'waggle_fuse'],
    ],
    [['sessions:create'], []],
    [['sessions:start'], []],
    [['sessions:read'], ['waggle_wait', 'waggle_read']],
    [['sessions:discover'], ['waggle_list']],
    [['sessions:organize'], ['waggle_keep', 'waggle_archive', 'waggle_rename']],
    [['sessions:message'], ['waggle_retry']],
  ] as const)('offers %j: %j', (capabilities, expected) => {
    expect(waggleActionsFor(capabilities)).toEqual(expected.toSorted())
  })

  it('says what a denied launch lacks', () => {
    expect(
      sessionsToolActionPermission('waggle_run', {
        capabilities: ['sessions:create'],
        modelMultiAgentEnabled: true,
      }),
    ).toEqual({
      permitted: false,
      reason: 'capability-denied',
      required: ['sessions:create', 'sessions:start'],
      missing: ['sessions:start'],
    })
    expect(() =>
      assertSessionsToolActionPermitted(
        { action: 'waggle_read', groupId: 'g' },
        { capabilities: ['sessions:discover'], modelMultiAgentEnabled: true },
      ),
    ).toThrow(
      'capability_denied: the hive action waggle_read requires sessions:read; this Session has no sessions:read.',
    )
  })

  it('does not hold the actions back when multi-agent work is off: they start no Worker', () => {
    expect(
      sessionsToolActionPermission('waggle_run', {
        capabilities: ['sessions:create', 'sessions:start'],
        modelMultiAgentEnabled: false,
      }),
    ).toEqual({ permitted: true })
  })
})
