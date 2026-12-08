import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import {
  openReady,
  PLAIN_SHELL,
  startTerminalApp,
  startTerminalHost,
  type TerminalApp,
  waitMarker,
} from './terminal-host-server.test-harness'

let logsDir = ''
let host: Awaited<ReturnType<typeof startTerminalHost>> | null = null
let app: TerminalApp | null = null

afterEach(async () => {
  app?.close()
  app = null
  await host?.stop()
  host = null
  if (logsDir !== '') await fs.rm(logsDir, { recursive: true, force: true })
  logsDir = ''
})

async function start() {
  logsDir ||= await fs.mkdtemp(path.join(os.tmpdir(), 'ow-terminal-reattach-'))
  host = await startTerminalHost({ logsDir })
  app = startTerminalApp(host.paths)
  return { host, app }
}

// A pane reattaches when the desktop app reconnected to a Session Host (ADR 0079). It attaches to
// the shell that runs, and never starts one: a Host that restarted under the pane has none.
describe('a pane reattaching over the real Host server', () => {
  it('attaches to the shell the Host still runs', async () => {
    const { host, app } = await start()
    const page = app.page('1.0')
    await openReady(app, 'session-1', 'main', page)
    const pid = host.record('session-1', 'main')?.live?.pid

    const snapshot = await app.open('session-1', 'main', '1.0', { attachOnly: true })

    expect(snapshot.running).toBe(true)
    expect(host.record('session-1', 'main')?.live?.pid).toBe(pid)
  }, 30_000)

  it('reports the shell ended, with its scrollback, after the Host restarted', async () => {
    const first = await start()
    const page = first.app.page('1.0')
    await openReady(first.app, 'session-1', 'main', page)
    await first.app.write('session-1', 'main', "printf 'BEFORE''STOP\\n'\n")
    await waitMarker(page, 'BEFORESTOP', 10_000)
    first.app.close()
    app = null
    // A graceful stop closes the shell and keeps its history.
    await Effect.runPromise(first.host.service.closeAll())
    await first.host.stop()
    host = null

    const next = await start()
    next.app.page('1.0')
    const snapshot = await next.app.open('session-1', 'main', '1.0', {
      ...PLAIN_SHELL,
      attachOnly: true,
    })

    expect(snapshot.running).toBe(false)
    expect(snapshot.history).toContain('BEFORESTOP')
    expect(next.host.record('session-1', 'main')).toBeUndefined()
    expect(next.host.service.hasLiveTerminals()).toBe(false)
  }, 30_000)

  it('starts no shell for an attach-only open on a draining Host either', async () => {
    const { host, app } = await start()
    app.page('1.0')
    const releaseRun = host.liveness.acquire('run')
    host.liveness.requestDrain('stop')
    try {
      const snapshot = await app.open('session-1', 'gone', '1.0', { attachOnly: true })

      expect(snapshot.running).toBe(false)
      expect(host.service.hasLiveTerminals()).toBe(false)
    } finally {
      releaseRun()
    }
  }, 30_000)
})
