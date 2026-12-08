import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type ToolCallback = (error: Error | null, out: string) => void

interface ToolCall {
  readonly file: string
  readonly args: readonly string[]
  readonly options: { readonly timeout?: number }
  readonly callback: ToolCallback
}

const toolCalls: ToolCall[] = []

vi.mock('node:child_process', () => ({
  execFile: (
    file: string,
    args: readonly string[],
    options: { readonly timeout?: number },
    callback: ToolCallback,
  ) => {
    toolCalls.push({ file, args, options, callback })
  },
}))

// The module reads the platform when it loads.
const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
Object.defineProperty(process, 'platform', { value: 'win32' })
const { superviseGitChild } = await import('../git-process-tree')

const GIT_PID = 5_100
const LIMIT_MS = 10
const TASKKILL_TIMEOUT_MS = 2_000

const signals: { readonly pid: number; readonly signal: string | number | undefined }[] = []

function fakeChild() {
  let exitListener: (() => void) | null = null
  const child = {
    pid: GIT_PID,
    onExit: (listener: () => void) => {
      exitListener = listener
    },
    destroyOutput: vi.fn(),
  }
  return { child, exit: () => exitListener?.() }
}

function taskkill() {
  const call = toolCalls.shift()
  if (call?.file !== 'taskkill') throw new Error('No taskkill call is waiting.')
  return call
}

beforeEach(() => {
  vi.useFakeTimers()
  toolCalls.length = 0
  signals.length = 0
  vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    signals.push({ pid, signal })
    return true
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

afterAll(() => {
  if (realPlatform) Object.defineProperty(process, 'platform', realPlatform)
})

/*
 * On Windows `taskkill /T /F` ends Git's tree. When it fails or passes its timeout, Git must still be
 * killed, or the call waits for Git with the repository's lock held (ADR 0079).
 */
describe('superviseGitChild on Windows', () => {
  it('kills Git itself when taskkill fails', async () => {
    const { child, exit } = fakeChild()
    const supervision = superviseGitChild(child, { timeoutMs: LIMIT_MS, signal: undefined })

    await vi.advanceTimersByTimeAsync(LIMIT_MS)
    const call = taskkill()
    expect(call.args).toEqual(['/pid', String(GIT_PID), '/T', '/F'])
    expect(call.options.timeout).toBe(TASKKILL_TIMEOUT_MS)
    let gone = false
    void supervision.gone().then(() => {
      gone = true
    })
    call.callback(new Error('Access is denied.'), '')
    await vi.advanceTimersByTimeAsync(0)

    expect(signals).toEqual([{ pid: GIT_PID, signal: 'SIGKILL' }])
    expect(child.destroyOutput).toHaveBeenCalledOnce()
    // Done without waiting for Git's exit: runGit waits for that through execFile's answer, so the
    // stop adds only taskkill's 2 s at most (ADR 0079).
    expect(gone).toBe(true)
    exit()
    expect(supervision.stoppedBy()).toBe('timeout')
    supervision.dispose()
  })

  it('kills Git itself when taskkill passes its timeout', async () => {
    const { child, exit } = fakeChild()
    const supervision = superviseGitChild(child, { timeoutMs: LIMIT_MS, signal: undefined })

    await vi.advanceTimersByTimeAsync(LIMIT_MS)
    const call = taskkill()
    // execFile kills a tool that passes its timeout and answers with the kill.
    await vi.advanceTimersByTimeAsync(call.options.timeout ?? 0)
    call.callback(Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' }), '')
    await vi.advanceTimersByTimeAsync(0)

    expect(signals).toEqual([{ pid: GIT_PID, signal: 'SIGKILL' }])
    exit()
    await supervision.gone()
    supervision.dispose()
  })

  it('signals nothing once Git has exited, before the limit or while taskkill runs', async () => {
    const before = fakeChild()
    const early = superviseGitChild(before.child, { timeoutMs: LIMIT_MS, signal: undefined })
    before.exit()
    await vi.advanceTimersByTimeAsync(LIMIT_MS)
    await early.gone()
    expect(toolCalls).toHaveLength(0)
    early.dispose()

    const during = fakeChild()
    const late = superviseGitChild(during.child, { timeoutMs: LIMIT_MS, signal: undefined })
    await vi.advanceTimersByTimeAsync(LIMIT_MS)
    const call = taskkill()
    during.exit()
    call.callback(null, '')
    await vi.advanceTimersByTimeAsync(0)
    await late.gone()

    expect(signals).toEqual([])
    late.dispose()
  })
})
