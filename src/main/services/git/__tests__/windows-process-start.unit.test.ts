import { afterEach, describe, expect, it, vi } from 'vitest'
import { windowsPowerShellHelperOutput } from '../../../windows-powershell-helper'
import {
  askWindowsProcessStart,
  isSameProcessRunning,
  readProcessStart,
  windowsProcessStart,
} from '../process-start'

type ChildProcesses = typeof import('node:child_process')

/** The one helper the reader starts: what it was started with, and what it prints. */
const helper = vi.hoisted(() => {
  const state: {
    command: string
    arguments: readonly string[]
    options: unknown
    input: string
    prints: string
    complains: string
    fails: boolean
    started: number
  } = {
    command: '',
    arguments: [],
    options: null,
    input: '',
    prints: '',
    complains: '',
    fails: false,
    started: 0,
  }
  return state
})

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<ChildProcesses & { readonly default: ChildProcesses }>()
  const execFile = (
    command: string,
    args: readonly string[],
    options: unknown,
    done: (error: Error | null, stdout: string, stderr: string) => void,
  ) => {
    Object.assign(helper, { command, arguments: args, options, started: helper.started + 1 })
    const stdin = {
      on: () => stdin,
      end: (input: string) => {
        helper.input = input
        queueMicrotask(() =>
          done(helper.fails ? new Error('timed out') : null, helper.prints, helper.complains),
        )
      },
    }
    return { stdin }
  }
  return { ...real, execFile, default: { ...real.default, execFile } }
})

const ESCAPE = String.fromCharCode(0x1b)
const NOON = Date.UTC(2026, 11, 11, 12)
const MINUTE_MS = 60_000
const ALMOST_A_MINUTE_MS = 59_000

/** As the reader takes it from the helper's standard output. */
const read = (stdout: string) => windowsProcessStart(windowsPowerShellHelperOutput(stdout))

/*
 * Windows is asked when a process started through Windows PowerShell 5.1, which prints the
 * creation time the kernel keeps with the process as a count. What is read from its output is
 * tested here on every system; that the helper starts, and that its count stays the same for a
 * process, is tested on Windows by `process-start.integration.test.ts` (the Windows Native
 * Helpers lane).
 */
describe('when a Windows process started', () => {
  it('is the count the helper prints', () => {
    expect(read('134094062412345678\r\n')).toBe('windows:134094062412345678')
  })

  it('is read past the terminal mode sequences a PowerShell host writes around its output', () => {
    expect(read(`${ESCAPE}[?1h134094062412345678\r\n${ESCAPE}[?1l`)).toBe(
      'windows:134094062412345678',
    )
  })

  it.each([
    ['nothing, as for a process that does not run', ''],
    ['an error’s text', 'Get-Process : Cannot find a process with the process identifier 4.\r\n'],
    ['a time in the machine’s own format', '11/12/2026 09:14:02\r\n'],
    ['two counts', '134094062412345678\r\n134094062412345679\r\n'],
  ])('is unknown when the helper prints %s', (_what, stdout) => {
    expect(read(stdout)).toBeNull()
  })

  describe('asked of Windows', () => {
    afterEach(() => {
      vi.restoreAllMocks()
      Object.assign(helper, { prints: '', complains: '', fails: false })
    })

    const onWindows = () => vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')

    it('starts Windows PowerShell with nothing on its command line but switches', async () => {
      onWindows()
      helper.prints = '134094062412345678\r\n'

      await expect(readProcessStart(4127)).resolves.toBe('windows:134094062412345678')

      expect(helper.command).toMatch(/\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/u)
      expect(helper.arguments).toEqual([
        ...['-NoLogo', '-NoProfile', '-NonInteractive'],
        ...['-Command', '-'],
      ])
      expect(helper.options).toMatchObject({ timeout: 20_000, windowsHide: true })
    })

    it('hands the process number over on standard input, as data in one line', async () => {
      onWindows()

      await readProcessStart(4127)

      expect(helper.input.endsWith("'4127'\n")).toBe(true)
      expect(helper.input.trimEnd().split('\n')).toHaveLength(1)
      expect(helper.input).toContain('$found.StartTime.ToFileTimeUtc()')
    })

    /*
     * The helper starts without `PSModulePath`, and Windows PowerShell then takes 12 to 15 seconds
     * to find a cmdlet whose module is not loaded: longer than the reader waits. The reader named
     * `ConvertFrom-Json` and `Get-Process` and read no start on Windows.
     */
    it('names no cmdlet for Windows PowerShell to go and find', async () => {
      onWindows()

      await readProcessStart(4127)

      expect(helper.input).not.toMatch(/\b[A-Z][a-z]+-[A-Z][a-z]+/u)
      expect(helper.input).toContain('[System.Diagnostics.Process]::GetProcessById(')
    })

    it('says everything the helper did, for a test on Windows to show', async () => {
      onWindows()
      Object.assign(helper, { prints: '', complains: 'no such process', fails: true })

      await expect(askWindowsProcessStart(4127)).resolves.toMatchObject({
        start: null,
        command: expect.stringMatching(/powershell\.exe$/u),
        stdout: '',
        stderr: 'no such process',
        failure: { message: 'timed out' },
      })
    })

    it('is unknown when the helper does not answer in time', async () => {
      onWindows()
      Object.assign(helper, { prints: '134094062412345678\r\n', fails: true })

      await expect(readProcessStart(4127)).resolves.toBeNull()
    })

    /*
     * This process's own start is read once and kept. A reading that found none was kept too, so
     * one PowerShell that did not answer in time left every lock of this process without a start
     * for as long as it ran.
     */
    it('asks again for this process’s own start a minute after a reading that found none', async () => {
      onWindows()
      vi.resetModules()
      const fresh = await import('../process-start')
      const clock = vi.spyOn(Date, 'now')
      clock.mockReturnValue(NOON)
      helper.fails = true
      await expect(fresh.ownProcessRecord()).resolves.toEqual({ pid: process.pid })
      Object.assign(helper, { prints: '134094062412345678\r\n', fails: false, started: 0 })

      // Not at every mutation: where the helper never answers, each asking takes its whole limit.
      clock.mockReturnValue(NOON + ALMOST_A_MINUTE_MS)
      await expect(fresh.ownProcessRecord()).resolves.toEqual({ pid: process.pid })
      expect(helper.started).toBe(0)

      clock.mockReturnValue(NOON + MINUTE_MS)
      const record = { pid: process.pid, systemStart: 'windows:134094062412345678' }
      await expect(fresh.ownProcessRecord()).resolves.toEqual(record)
      // And an answer is kept: the helper is not started for it again.
      clock.mockReturnValue(NOON + MINUTE_MS + MINUTE_MS)
      await expect(fresh.ownProcessRecord()).resolves.toEqual(record)
      expect(helper.started).toBe(1)
    })

    // A start that cannot be read proves nothing either way.
    it('takes a running process for the writer when its start cannot be read', async () => {
      onWindows()
      helper.fails = true

      await expect(
        isSameProcessRunning({ pid: process.pid, systemStart: 'windows:134094062412345678' }),
      ).resolves.toBe(true)
    })

    it('tells a running process from an earlier one that had its number', async () => {
      onWindows()
      helper.prints = '134094062412345679\r\n'

      await expect(
        isSameProcessRunning({ pid: process.pid, systemStart: 'windows:134094062412345678' }),
      ).resolves.toBe(false)
    })
  })
})
