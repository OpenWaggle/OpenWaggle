import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { terminalKeyOf } from '@shared/types/terminal'
import { afterEach, describe, expect, it } from 'vitest'
import {
  delay,
  joined,
  openReady,
  PLAIN_SHELL,
  startTerminalApp,
  startTerminalHost,
  type TerminalApp,
  waitFor,
  waitMarker,
} from './terminal-host-server.test-harness'

const TEST_TIMEOUT_MS = 60_000

let host: Awaited<ReturnType<typeof startTerminalHost>> | null = null
let app: TerminalApp | null = null

afterEach(async () => {
  app?.close()
  app = null
  await host?.stop()
  host = null
})

async function start(options: { readonly logsDir?: string } = {}) {
  host = await startTerminalHost(options)
  app = startTerminalApp(host.paths)
  return { host, app }
}

describe('Session Host terminals over the real Host server', () => {
  it(
    'opens, takes input, resizes, streams output that the renderer acknowledges, and closes',
    async () => {
      const { host, app } = await start()
      const page = app.page('1.0')
      const snapshot = await openReady(app, 'session-1', 'main', page)
      expect(snapshot.running).toBe(true)

      await app.request('terminal:resize', app.lane('session-1', 'main'), [
        'session-1',
        'main',
        100,
        40,
      ])
      await app.write('session-1', 'main', 'printf \'SIZE %s\\n\' "$(stty size)"\n')
      await waitMarker(page, 'SIZE 40 100', 10_000)

      // Every chunk was acknowledged, so nothing waits in flight for the renderer.
      await waitFor(() => host.record('session-1', 'main')?.inFlightOutput === null, 5_000, 'ack')
      expect(host.record('session-1', 'main')?.live?.outputPaused).not.toBe(true)

      await app.request('terminal:close', app.lane('session-1', 'main'), [
        'session-1',
        'main',
        false,
      ])
      await waitFor(() => page.others.some((event) => event.type === 'closed'), 5_000, 'closed')
      expect(host.service.hasLiveTerminals()).toBe(false)
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'reattaches a beta.52 terminal with its scrollback and the last chunk a crashed window left',
    async () => {
      const logsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-beta52-history-'))
      const workingPath = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), 'ow-beta52-cwd-')),
      )
      try {
        await writeBeta52History(logsDir, workingPath)
        const { app } = await start({ logsDir })
        app.page('1.0')

        const snapshot = await app.open(BETA52_OWNER, BETA52_TERMINAL, '1.0', {
          ...PLAIN_SHELL,
          cwd: workingPath,
        })

        expect(snapshot.history).toContain('code .')
        expect(snapshot.history).toContain(BETA52_CRASH_CHUNK.trim())
      } finally {
        await fs.rm(logsDir, { recursive: true, force: true })
        await fs.rm(workingPath, { recursive: true, force: true })
      }
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'keeps a running shell usable on a draining Host and starts no new one',
    async () => {
      const { host, app } = await start()
      const page = app.page('1.0')
      await openReady(app, 'session-1', 'main', page)
      const releaseRun = host.liveness.acquire('run')
      host.liveness.requestDrain('upgrade')
      try {
        const lane = app.lane('session-1', 'main')
        // A Session switch or a reload reattaches; typing, resizing and clearing go on.
        app.page('1.1')
        await expect(app.open('session-1', 'main', '1.1', PLAIN_SHELL)).resolves.toMatchObject({
          running: true,
        })
        await app.write('session-1', 'main', "printf 'STILL''HERE\\n'\n")
        await waitMarker(page, 'STILLHERE', 10_000)
        await expect(
          app.request('terminal:resize', lane, ['session-1', 'main', 90, 30]),
        ).resolves.toBeUndefined()
        await expect(
          app.request('terminal:clear', lane, ['session-1', 'main']),
        ).resolves.toBeUndefined()

        // A new shell waits for the next Host.
        await expect(app.open('session-1', 'second', '1.1', PLAIN_SHELL)).rejects.toMatchObject({
          code: 'host_draining',
        })
        expect(host.record('session-1', 'second')).toBeUndefined()
        await expect(
          app.request('terminal:restart', lane, [
            { ownerKey: 'session-1', terminalId: 'main', cwd: os.tmpdir(), cols: 80, rows: 24 },
            '1.1',
          ]),
        ).rejects.toMatchObject({ code: 'host_draining' })

        // The tab can still be closed.
        await app.request('terminal:close', lane, ['session-1', 'main', false])
        expect(host.service.hasLiveTerminals()).toBe(false)
      } finally {
        releaseRun()
      }
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'leaves a shell running for the next app after the app died, with its scrollback',
    async () => {
      const { host, app } = await start()
      const page = app.page('1.0')
      await openReady(app, 'session-1', 'main', page)
      const pid = host.record('session-1', 'main')?.live?.pid
      await app.write('session-1', 'main', "printf 'BEFORE''CRASH\\n'\n")
      await waitMarker(page, 'BEFORECRASH', 5_000)

      app.close()
      await delay(300)
      expect(host.record('session-1', 'main')?.live?.pid).toBe(pid)

      const next = startTerminalApp(host.paths)
      try {
        // A new desktop process numbers its pages from the start again.
        const nextPage = next.page('1.0')
        const snapshot = await next.open('session-1', 'main', '1.0', PLAIN_SHELL)
        expect(snapshot.history).toContain('BEFORECRASH')
        await next.write('session-1', 'main', "printf 'AF''TER\\n'\n")
        await waitMarker(nextPage, 'AFTER', 10_000)
        expect(joined(nextPage)).not.toContain('BEFORECRASH')
      } finally {
        next.close()
      }
    },
    TEST_TIMEOUT_MS,
  )
})

/*
 * Terminal history as v1.0.0-beta.52's window wrote it to `userData/terminal-logs`: the file
 * names, `.meta`, `.cwd` and `.cursor` formats are the ones that version shipped (checked against
 * a real beta.52 profile and `terminal-history-cursor.ts` at the v1.0.0-beta.52 tag), and the log
 * is abridged from that profile's zsh prompt with the user and host names replaced. Its last
 * chunk was journaled in the cursor but never reached the log: the window crashed between the
 * two writes.
 */
const BETA52_OWNER = '47232779-55d1-4e3d-8c42-b9a6e48538ee'
const BETA52_TERMINAL = '9772fe15-d624-4692-8b69-9417f29f007b'
const BETA52_LOG = [
  '\u001b]2;person@workstation:~/Projects/OpenWaggle\u0007\u001b]1;..ts/OpenWaggle\u0007',
  '\r\u001b[0m\u001b[27m\u001b[24m\u001b[J\u001b[01;32m➜  \u001b[36mOpenWaggle\u001b[00m ',
  '\u001b[01;34mgit:(\u001b[31mmain\u001b[34m) \u001b[33m✗\u001b[00m ',
  '\u001b]633;B;INYINlUItevk5Rf_O04sC4kq\u0007\u001b[K\u001b[?1h\u001b=\u001b[?2004h',
  'c\bcode .\u001b[?1l\u001b>\u001b[?2004l\r\r\n',
  '\u001b]2;code .\u0007\u001b]1;code\u0007',
].join('')
const BETA52_CRASH_CHUNK = 'opened the folder in the editor\r\n'

async function writeBeta52History(logsDir: string, workingPath: string) {
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest('base64url')
  const key = terminalKeyOf(BETA52_OWNER, BETA52_TERMINAL)
  const base = path.join(logsDir, `${digest(BETA52_OWNER)}.${digest(key)}`)
  const previousBytes = Buffer.byteLength(BETA52_LOG)
  await fs.mkdir(logsDir, { recursive: true, mode: 0o700 })
  await fs.writeFile(`${base}.log`, BETA52_LOG, { mode: 0o600 })
  await fs.writeFile(`${base}.meta`, key, { mode: 0o600 })
  await fs.writeFile(`${base}.cwd`, workingPath, { mode: 0o600 })
  await fs.writeFile(
    `${base}.cursor`,
    JSON.stringify({
      kind: 'append',
      endOffset: previousBytes + Buffer.byteLength(BETA52_CRASH_CHUNK),
      previousBytes,
      text: BETA52_CRASH_CHUNK,
    }),
    { mode: 0o600 },
  )
}
