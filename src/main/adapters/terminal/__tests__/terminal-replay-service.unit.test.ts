import { Buffer } from 'node:buffer'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Terminal } from '@xterm/xterm'
import { stripTerminalReplaySequences } from '../terminal-history-sanitizer'
import {
  COLD_REPLAY_STATE_BOUNDARY,
  coldTerminalReplay,
  PREVIOUS_TERMINAL_SESSION_SEPARATOR,
} from '../terminal-replay'
import {
  feed,
  OUTPUT_FLUSH_MS,
  OWNER,
  open,
  openInput,
  ptys,
  service,
  settle,
  setupTerminalServiceActionsTest,
  spawn,
  TERMINAL_ID,
  TERMINAL_KEY,
  teardownTerminalServiceActionsTest,
  workDirA,
} from './terminal-service-actions-test-harness'

const BANNER = '── Previous terminal session ──'

/** The rows a pane's xterm shows after it wrote `data`, without the blank rows below them. */
async function renderedRows(data: string) {
  const terminal = new Terminal({ cols: 40, rows: 10, scrollback: 100 })
  await new Promise<void>((resolve) => terminal.write(data, resolve))
  const buffer = terminal.buffer.active
  const rows = Array.from({ length: buffer.length }, (_, index) =>
    (buffer.getLine(index)?.translateToString(true) ?? '').trimEnd(),
  )
  terminal.dispose()
  while (rows.at(-1) === '') rows.pop()
  return rows
}

describe('terminal replay service integration', () => {
  beforeEach(setupTerminalServiceActionsTest)
  afterEach(teardownTerminalServiceActionsTest)

  it('labels persisted cold replay once while keeping hot reattach seamless', async () => {
    service.history.append(TERMINAL_KEY, 'previous output\n')
    await service.history.flush()

    const cold = await open(workDirA)
    await settle()
    const hot = await open(workDirA)

    expect(cold.history).toBe(
      `previous output\n${COLD_REPLAY_STATE_BOUNDARY}${PREVIOUS_TERMINAL_SESSION_SEPARATOR}`,
    )
    expect(hot.history).toBe(cold.history)
    expect(hot.history.split('Previous terminal session')).toHaveLength(2)
    // The saved history marks where the new shell began, for the next cold replay.
    await service.history.flush()
    await expect(service.history.read(TERMINAL_KEY)).resolves.toBe(
      stripTerminalReplaySequences(cold.history),
    )
    expect(spawn).toHaveBeenCalledOnce()
  })

  // Round 5 QA (P4-4): the replay after a second Host stop lost the first banner, and the new
  // shell's first prompt (which starts with a carriage return) overwrote the old last prompt row.
  it('keeps each earlier banner and last prompt row in a replay of a replay', async () => {
    service.history.append(TERMINAL_KEY, 'old % ')
    await service.history.flush()
    await open(workDirA)
    await settle()
    feed(0, '\r\x1b[Jnew % echo hi\r\nhi\r\nnew % ')
    await vi.advanceTimersByTimeAsync(OUTPUT_FLUSH_MS)
    await service.history.flush()

    // What the next Host replays once this one stopped.
    const saved = await service.history.read(TERMINAL_KEY)
    // xterm parses on a real timer.
    vi.useRealTimers()

    expect(await renderedRows(coldTerminalReplay(saved))).toEqual([
      'old %',
      BANNER,
      'new % echo hi',
      'hi',
      'new %',
      BANNER,
    ])
  })

  it('marks a restarted shell in the saved history too', async () => {
    await open(workDirA)
    await settle()
    feed(0, 'hello')
    await vi.advanceTimersByTimeAsync(OUTPUT_FLUSH_MS)
    ptys[0]?.emitExit(7)
    await settle()

    await open(workDirA)
    await service.history.flush()

    // Reading saved history drops the state resets; the banner and the line break stay.
    await expect(service.history.read(TERMINAL_KEY)).resolves.toBe(
      `hello\r\n\x1b[0m${PREVIOUS_TERMINAL_SESSION_SEPARATOR}`,
    )
  })

  // The shell's last output ends with a line break and then only sequences a replay drops.
  it('adds no blank row above the banner of a restarted shell whose output ended in marks', async () => {
    await open(workDirA)
    await settle()
    feed(0, 'old % exit\r\n\x1b[?2004l\x1b]133;D;0\x07')
    await vi.advanceTimersByTimeAsync(OUTPUT_FLUSH_MS)
    ptys[0]?.emitExit(0)
    await settle()
    await open(workDirA)
    feed(1, 'new % ')
    await vi.advanceTimersByTimeAsync(OUTPUT_FLUSH_MS)
    await service.history.flush()

    const saved = await service.history.read(TERMINAL_KEY)
    // xterm parses on a real timer.
    vi.useRealTimers()

    expect(await renderedRows(coldTerminalReplay(saved))).toEqual([
      'old % exit',
      BANNER,
      'new %',
      BANNER,
    ])
  })

  it('drops a live program palette probe from a hot reattach snapshot (#385)', async () => {
    await open(workDirA)
    await settle()
    const probe = Array.from({ length: 16 }, (_, index) => `\x1b]4;${index};?\x1b\\`).join('')
    feed(0, `pi${probe}\x1b]11;?\x07\x1b[c exited\r\n$ `)
    await vi.advanceTimersByTimeAsync(OUTPUT_FLUSH_MS)
    await service.history.flush()

    const reattached = await open(workDirA)

    expect(reattached.history).toBe('pi exited\r\n$ ')
    await expect(service.history.read(TERMINAL_KEY)).resolves.toBe('pi exited\r\n$ ')
  })

  it('includes an incomplete sanitizer tail in a hot replacement snapshot', async () => {
    await open(workDirA)
    await settle()
    const sequencePrefix = '\x1b[38;5;19'
    feed(0, `before${sequencePrefix}`)
    await vi.advanceTimersByTimeAsync(OUTPUT_FLUSH_MS)
    await service.history.flush()

    const replacement = await open(workDirA)

    expect(replacement.history).toBe(`before${sequencePrefix}`)
    expect(replacement.outputBytes).toBe(Buffer.byteLength(`before${sequencePrefix}`, 'utf8'))
    await expect(service.history.read(TERMINAL_KEY)).resolves.toBe('before')

    feed(0, '6mred')
    expect(service.records.get(TERMINAL_KEY)?.scrollback.toString()).toBe(
      `before${sequencePrefix}6mred`,
    )
  })

  it('carries an incomplete live escape tail across owner migration snapshots', async () => {
    const draftOwner = 'draft:/repo'
    const sessionOwner = 'session-born'
    const sessionKey = `${sessionOwner}::${TERMINAL_ID}`
    const sequencePrefix = '\x1b[38;5;19'
    await Effect.runPromise(service.open({ ...openInput(workDirA), ownerKey: draftOwner }))
    await settle()
    ptys[0]?.dataListeners[0]?.(`draft${sequencePrefix}`)

    await Effect.runPromise(service.migrateOwner(draftOwner, sessionOwner))
    const attached = await Effect.runPromise(
      service.open({ ...openInput(workDirA), ownerKey: sessionOwner }),
    )

    expect(attached.history).toBe(`draft${sequencePrefix}`)
    expect(service.records.get(sessionKey)?.sanitizer.pendingRawTail()).toBe(sequencePrefix)
    await service.history.flush()
    await expect(service.history.read(sessionKey)).resolves.toBe('draft')
  })

  it('sanitizes in-memory scrollback before respawning a dead shell', async () => {
    await open(workDirA)
    await settle()
    feed(0, 'hello')
    await vi.advanceTimersByTimeAsync(OUTPUT_FLUSH_MS)
    ptys[0]?.emitExit(7)
    await settle()
    expect(service.records.get(TERMINAL_KEY)?.live).toBeNull()
    await expect(
      Effect.runPromise(service.write(OWNER, TERMINAL_ID, 'must wait for restart')),
    ).resolves.toEqual({
      status: 'rejected',
      acceptedBytes: 0,
      reason: 'terminal-not-open',
    })

    const result = await open(workDirA)

    expect(result).toMatchObject({
      history: `hello\r\n${COLD_REPLAY_STATE_BOUNDARY}${PREVIOUS_TERMINAL_SESSION_SEPARATOR}`,
      outputBytes: 5,
      outputGeneration: 2,
      running: true,
    })
    expect(spawn).toHaveBeenCalledTimes(2)
    await settle()
    const record = service.records.get(TERMINAL_KEY)
    expect(record?.live?.pty).toBe(ptys[1]?.pty)
    expect(record?.exitCode).toBeNull()
  })

  it('turns a dead TUI screen into an inert transcript before respawn', async () => {
    await open(workDirA)
    await settle()
    feed(
      0,
      `body\x1b[?1049h\x1b[2J\x1b[H\x1b[3;20r\x1b[31mred\x1b]8;;https://example.com\x1b\\link`,
    )
    ptys[0]?.exitListeners[0]?.({ exitCode: 0 })

    const result = await open(workDirA)
    const expected = `body\x1b[31mredlink\r\n${COLD_REPLAY_STATE_BOUNDARY}${PREVIOUS_TERMINAL_SESSION_SEPARATOR}`

    expect(result.history).toBe(expected)
    expect(result.history).not.toContain('\x1b[2J')
    expect(result.history).not.toContain('\x1b[3;20r')
    expect(service.records.get(TERMINAL_KEY)?.scrollback.toString()).toBe(expected)
  })
})
