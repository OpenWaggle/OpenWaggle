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

describe('who started the active Run', () => {
  let temporaryRoot = ''
  const runtimes: ReturnType<typeof makeRuntime>[] = []

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-run-origin-'))
  })

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()))
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function workerWithActiveRun(name: string, intent: { readonly callerId: string } | null) {
    const runtime = makeRuntime(path.join(temporaryRoot, `${name}.sqlite`))
    runtimes.push(runtime)
    await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
          VALUES (
            ${'run-active'}, ${'worker'}, ${'active'},
            ${intent === null ? null : JSON.stringify(intent)}, ${5}, ${5}
          )
        `
        yield* sql`
          UPDATE session_control_states SET active_run_id = ${'run-active'}
          WHERE session_id = ${'worker'}
        `
      }),
    )
    return runtime
  }

  // #667: the Queen could not tell the person was working with the Worker directly.
  it.each([
    { name: 'person', intent: { callerId: 'gui:local-user' }, kind: 'user' },
    { name: 'no-caller', intent: null, kind: 'user' },
    { name: 'queen', intent: { callerId: 'session-agent:queen:run-queen' }, kind: 'session-agent' },
  ])('status and read name the $name as who started it', async ({ name, intent, kind }) => {
    const runtime = await workerWithActiveRun(name, intent)

    const status = await executeQuery(runtime, { operation: 'status', sessionId: 'worker' })
    const read = await executeQuery(runtime, { operation: 'read', sessionId: 'worker' })

    expect(status.outcome).toMatchObject({
      activeRunId: 'run-active',
      activeRunStartedBy: { kind },
    })
    expect(read.outcome).toMatchObject({ runtime: { activeRunStartedBy: { kind } } })
  })

  it('names no starter for an idle Session', async () => {
    const runtime = makeRuntime(path.join(temporaryRoot, 'idle.sqlite'))
    runtimes.push(runtime)

    const status = await executeQuery(runtime, { operation: 'status', sessionId: 'worker' })

    expect(status.outcome).not.toHaveProperty('activeRunStartedBy')
  })
})
