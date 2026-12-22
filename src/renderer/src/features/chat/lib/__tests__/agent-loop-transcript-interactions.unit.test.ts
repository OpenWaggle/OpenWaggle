import { describe, expect, it } from 'vitest'
import { isAuthorizationRequest } from '../agent-authorization-ribbon-model'
import { parseAgentLoopEvent } from '../agent-loop-transcript-event-parser'
import { parseInteraction } from '../agent-loop-transcript-interactions'

/**
 * Rehydration from persisted history.
 *
 * A request replayed after a reload has to survive as an authorization request. Dropping the grant
 * key kept the purpose but made `isAuthorizationRequest` false, so the ribbon degraded to a plain
 * question and the user could no longer keep an approval they had just been offered.
 */
const persisted = {
  createdAt: 1,
  interactionId: 'auth-1',
  kind: 'confirm',
  message: 'Server: github-issues',
  purpose: 'authorization',
  runId: 'run-1',
  sessionId: 'session-1',
  source: 'pi-ui',
  title: 'Allow GitHub Issues to reach api.github.com?',
}

describe('rehydrating an authorization request', () => {
  it('restores the grant key so the scope choices survive a reload', () => {
    const parsed = parseInteraction({
      ...persisted,
      scopeKey: {
        capability: 'mcp.tool-call',
        requester: 'github-issues',
        requesterId: 'github-issues-id',
        resource: 'list_issues',
      },
    })

    expect(parsed).not.toBeNull()
    expect(parsed && isAuthorizationRequest(parsed)).toBe(true)
    expect(parsed?.kind === 'confirm' && parsed.scopeKey).toEqual({
      capability: 'mcp.tool-call',
      requester: 'github-issues',
      requesterId: 'github-issues-id',
      resource: 'list_issues',
    })
  })

  it('keeps a key that has no resource, such as sampling', () => {
    const parsed = parseInteraction({
      ...persisted,
      scopeKey: { capability: 'mcp.sampling', requester: 'github-issues', requesterId: 'gh-id' },
    })

    expect(parsed?.kind === 'confirm' && parsed.scopeKey).toEqual({
      capability: 'mcp.sampling',
      requester: 'github-issues',
      requesterId: 'gh-id',
    })
  })

  it('drops a key whose capability this build does not know, rather than inventing one', () => {
    // A newer build could persist a capability this one cannot enforce. Degrading to a prompt with no
    // scope choices is safe; keeping a partial key would match the wrong thing.
    const parsed = parseInteraction({
      ...persisted,
      scopeKey: { capability: 'shell.exec', requester: 'github-issues', requesterId: 'gh-id' },
    })

    expect(parsed?.kind === 'confirm' && parsed.scopeKey).toBeUndefined()
    expect(parsed && isAuthorizationRequest(parsed)).toBe(false)
  })

  it('drops a key with no requester id, since it could not be matched safely', () => {
    // A grant written by an older build carries no identity. Degrading to a prompt is safe; keeping a
    // name-only key would reintroduce the rename hazard the id exists to remove.
    const parsed = parseInteraction({
      ...persisted,
      scopeKey: {
        capability: 'mcp.tool-call',
        requester: 'github-issues',
        resource: 'list_issues',
      },
    })

    expect(parsed?.kind === 'confirm' && parsed.scopeKey).toBeUndefined()
    expect(parsed && isAuthorizationRequest(parsed)).toBe(false)
  })

  it('never widens an unknown purpose into authorization', () => {
    const parsed = parseInteraction({ ...persisted, purpose: 'something-new' })

    expect(parsed?.kind === 'confirm' && parsed.purpose).toBe('user-input')
  })
})

describe('rehydrating with the tolerant fields', () => {
  it.each([
    {
      name: 'leaves out a malformed timeout',
      input: { ...persisted, timeoutMs: 'soon' },
      expected: { ...persisted, purpose: 'authorization' },
    },
    {
      name: 'never renders a replayed custom interaction and keeps only its overlay flag',
      input: {
        ...persisted,
        kind: 'custom',
        customType: 42,
        payload: { ok: true },
        renderer: { kind: 'other', supported: true, overlay: true },
      },
      expected: {
        createdAt: 1,
        interactionId: 'auth-1',
        kind: 'custom',
        runId: 'run-1',
        sessionId: 'session-1',
        source: 'pi-ui',
        customType: 'pi-tui-custom',
        payload: { ok: true },
        renderer: { kind: 'pi-tui-custom', supported: false, overlay: true },
      },
    },
  ])('$name', ({ input, expected }) => {
    expect(parseInteraction(input)).toEqual(expected)
  })

  it('rejects an interaction without its identity', () => {
    expect(parseInteraction({ ...persisted, sessionId: 7 })).toBeNull()
  })
})

describe('rehydrating usage-limit pause audit nodes (issue 689)', () => {
  const beta57Pause = {
    createdAt: 1,
    interactionId: 'pause-1',
    kind: 'confirm',
    message: 'Pick another model to continue on, wait for the reset, or stop the Run.',
    purpose: 'user-input',
    respondents: 'person',
    runId: 'run-1',
    sessionId: 'session-1',
    source: 'pi-ui',
    title: 'OpenAI limit reached',
    usageLimit: {
      limit: 'usage-limit-reached',
      provider: 'openai-codex',
      providerName: 'OpenAI',
      model: 'openai-codex/gpt-6',
      choices: ['anthropic/opus'],
    },
  }

  it('decodes stored beta.57 request and resolved nodes without thinkingLevel fields', () => {
    expect(parseInteraction(beta57Pause)).toEqual(beta57Pause)

    const resolved = {
      type: 'agent_interaction_resolved',
      runId: 'run-1',
      interactionId: 'pause-1',
      kind: 'confirm',
      status: 'resolved',
      timestamp: 2,
      response: {
        kind: 'confirm',
        accepted: true,
        usageLimit: { choice: 'continue', model: 'anthropic/opus' },
      },
    }
    expect(parseAgentLoopEvent(resolved)).toEqual(resolved)
  })

  it('decodes request and resolved nodes carrying thinkingLevel and choiceThinkingLevels', () => {
    const withThinking = {
      ...beta57Pause,
      usageLimit: {
        ...beta57Pause.usageLimit,
        thinkingLevel: 'high',
        choiceThinkingLevels: { 'anthropic/opus': ['off', 'medium', 'high'] },
      },
    }
    expect(parseInteraction(withThinking)).toEqual(withThinking)

    const resolved = {
      type: 'agent_interaction_resolved',
      runId: 'run-1',
      interactionId: 'pause-1',
      kind: 'confirm',
      status: 'resolved',
      timestamp: 2,
      response: {
        kind: 'confirm',
        accepted: true,
        usageLimit: { choice: 'continue', model: 'anthropic/opus', thinkingLevel: 'high' },
      },
    }
    expect(parseAgentLoopEvent(resolved)).toEqual(resolved)
  })
})
