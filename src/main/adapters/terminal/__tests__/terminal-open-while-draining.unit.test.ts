import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TerminalNewShellRefusedError } from '../../../ports/terminal-service'
import {
  feed,
  open,
  openInput,
  ptys,
  service,
  settle,
  setupTerminalServiceActionsTest,
  spawn,
  teardownTerminalServiceActionsTest,
  workDirA,
  workDirB,
} from './terminal-service-actions-test-harness'

const draining = { refuseNewShell: () => true }
const openWhileDraining = (cwd: string, terminalId = 'main') =>
  Effect.runPromise(service.open({ ...openInput(cwd), terminalId }, draining))

// A draining Session Host attaches a page to a running shell but starts no shell (ADR 0079).
describe('opening a terminal while the Host drains', () => {
  beforeEach(setupTerminalServiceActionsTest)
  afterEach(teardownTerminalServiceActionsTest)

  it('attaches to the running shell', async () => {
    await open(workDirA)
    await settle()
    feed(0, 'prompt$ ')

    await expect(openWhileDraining(workDirA)).resolves.toMatchObject({ running: true })
    expect(spawn).toHaveBeenCalledOnce()
  })

  it('refuses a new terminal without making a record', async () => {
    await expect(openWhileDraining(workDirA, 'second')).rejects.toBeInstanceOf(
      TerminalNewShellRefusedError,
    )
    expect(spawn).not.toHaveBeenCalled()
    expect(service.records.size).toBe(0)
  })

  it('refuses to start the shell of a terminal whose shell exited', async () => {
    await open(workDirA)
    await settle()
    ptys[0]?.emitExit(0)
    await settle()

    await expect(openWhileDraining(workDirA)).rejects.toBeInstanceOf(TerminalNewShellRefusedError)
    expect(spawn).toHaveBeenCalledOnce()
  })

  it('refuses an open in another folder, which would start the shell again there', async () => {
    await open(workDirA)
    await settle()

    await expect(openWhileDraining(workDirB)).rejects.toBeInstanceOf(TerminalNewShellRefusedError)
    expect(spawn).toHaveBeenCalledOnce()
    expect(ptys[0]?.kill).not.toHaveBeenCalled()
  })
})
