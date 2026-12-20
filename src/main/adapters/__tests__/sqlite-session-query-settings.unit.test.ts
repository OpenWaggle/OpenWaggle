import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  executeSessionQuery as executeQuery,
  makeSessionQueryRuntime as makeRuntime,
} from './sqlite-session-query-test-layer'

/** `read` and `status` report the Session's model and thinking level (#443). */
describe('SQLite Session query model and thinking level', () => {
  let temporaryRoot = ''
  const runtimes: ReturnType<typeof makeRuntime>[] = []

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-session-settings-'))
  })

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()))
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  function runtimeWithProfiles(name: string, profiles: Readonly<Record<string, string | null>>) {
    const runtime = makeRuntime(path.join(temporaryRoot, `${name}.sqlite`))
    runtimes.push(runtime)
    return runtime
      .runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          for (const [sessionId, profileJson] of Object.entries(profiles)) {
            yield* profileJson === null
              ? sql`DELETE FROM session_execution_profiles WHERE session_id = ${sessionId}`
              : sql`
                  UPDATE session_execution_profiles SET profile_json = ${profileJson}
                  WHERE session_id = ${sessionId}
                `
          }
        }),
      )
      .then(() => runtime)
  }

  it('reads an idle Session’s model and thinking level from its profile', async () => {
    const runtime = await runtimeWithProfiles('idle', {
      worker: JSON.stringify({
        agentDefinitionName: 'reviewer',
        modelId: 'anthropic/claude-opus-4.6',
        thinkingLevel: 'high',
      }),
    })

    const read = await executeQuery(runtime, { operation: 'read', sessionId: 'worker' })
    const status = await executeQuery(runtime, { operation: 'status', sessionId: 'worker' })

    expect(read.outcome).toMatchObject({
      operation: 'read',
      session: { sessionId: 'worker', agentDefinitionName: 'reviewer' },
      model: 'anthropic/claude-opus-4.6',
      thinkingLevel: 'high',
      runtime: { activeRunId: null },
    })
    expect(status.outcome).toMatchObject({
      operation: 'status',
      sessionId: 'worker',
      activeRunId: null,
      model: 'anthropic/claude-opus-4.6',
      thinkingLevel: 'high',
    })
  })

  it('keeps the model and thinking level out of the summaries list and search return', async () => {
    const runtime = await runtimeWithProfiles('summaries', {
      worker: JSON.stringify({ modelId: 'anthropic/claude-opus-4.6', thinkingLevel: 'high' }),
    })

    const listed = await executeQuery(runtime, { operation: 'list', limit: 10 })
    const read = await executeQuery(runtime, { operation: 'read', sessionId: 'worker' })

    expect(JSON.stringify(listed.outcome)).not.toContain('claude-opus-4.6')
    expect(read.outcome).toHaveProperty('session')
    expect(read.outcome).not.toHaveProperty('session.model')
    expect(read.outcome).not.toHaveProperty('session.thinkingLevel')
  })

  it('reports neither for a Session without a profile', async () => {
    const runtime = await runtimeWithProfiles('no-profile', { other: null })

    const read = await executeQuery(runtime, { operation: 'read', sessionId: 'other' })
    const status = await executeQuery(runtime, { operation: 'status', sessionId: 'other' })

    expect(read.outcome).toMatchObject({ operation: 'read', session: { sessionId: 'other' } })
    expect(status.outcome).toMatchObject({ operation: 'status', sessionId: 'other' })
    for (const outcome of [read.outcome, status.outcome]) {
      expect(outcome).not.toHaveProperty('model')
      expect(outcome).not.toHaveProperty('thinkingLevel')
    }
  })

  it('leaves out a model or thinking level the profile does not hold as one', async () => {
    const runtime = await runtimeWithProfiles('unreadable', {
      queen: JSON.stringify({ modelId: 42, thinkingLevel: 'enormous' }),
      worker: '{not json',
      other: JSON.stringify({ modelId: '', thinkingLevel: 'low' }),
    })

    const outcomes = await Promise.all(
      ['queen', 'worker'].flatMap((sessionId) => [
        executeQuery(runtime, { operation: 'read', sessionId }),
        executeQuery(runtime, { operation: 'status', sessionId }),
      ]),
    )
    const other = await executeQuery(runtime, { operation: 'status', sessionId: 'other' })

    for (const { outcome } of outcomes) {
      expect(outcome).not.toHaveProperty('error')
      expect(outcome).not.toHaveProperty('model')
      expect(outcome).not.toHaveProperty('thinkingLevel')
    }
    expect(other.outcome).not.toHaveProperty('model')
    expect(other.outcome).toMatchObject({ thinkingLevel: 'low' })
  })
})
