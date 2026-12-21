/**
 * Runs an extracted standalone Host's `bin/openwaggle` for `scripts/standalone-tarball-smoke.ts`:
 * one command to its end, the Host state `status --json` reports, and a foreground `host run`
 * that must serve and stop with code 0 on SIGTERM. Dependency-free, like the smoke.
 */
import { type ChildProcess, spawn } from 'node:child_process'

const COMMAND_TIMEOUT_MS = 60_000
const STATUS_POLL_INTERVAL_MS = 250
const STOP_TIMEOUT_MS = 30_000

interface CommandResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

export function runLauncher(launcherPath: string, args: readonly string[], env: NodeJS.ProcessEnv) {
  return new Promise<CommandResult>((resolve, reject) => {
    const child = spawn(launcherPath, [...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(
        new Error(`openwaggle ${args.join(' ')} timed out after ${String(COMMAND_TIMEOUT_MS)} ms.`),
      )
    }, COMMAND_TIMEOUT_MS)
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      resolve({ exitCode: code ?? -1, stdout, stderr })
    })
  })
}

export async function expectLauncherSuccess(
  launcherPath: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
) {
  const result = await runLauncher(launcherPath, args, env)
  if (result.exitCode !== 0) {
    throw new Error(
      `openwaggle ${args.join(' ')} exited with code ${String(result.exitCode)} (expected 0).\nstderr: ${result.stderr.trim()}`,
    )
  }
  return result.stdout
}

export async function readHostState(launcherPath: string, env: NodeJS.ProcessEnv) {
  const stdout = await expectLauncherSuccess(launcherPath, ['status', '--json'], env)
  const parsed: unknown = JSON.parse(stdout)
  if (typeof parsed !== 'object' || parsed === null || !('result' in parsed)) {
    throw new Error(`Unexpected status --json output: ${stdout}`)
  }
  const { result } = parsed
  if (typeof result !== 'object' || result === null || !('host' in result)) {
    throw new Error(`Unexpected status --json result: ${stdout}`)
  }
  const { host } = result
  if (typeof host !== 'object' || host === null || !('state' in host)) {
    throw new Error(`Unexpected status --json host field: ${stdout}`)
  }
  const { state } = host
  if (typeof state !== 'string') {
    throw new Error(`Unexpected status --json host.state: ${stdout}`)
  }
  return state
}

interface ChildExit {
  readonly exitCode: number | null
  readonly signal: NodeJS.Signals | null
}

/** Whether `child` has ended, with a code or by a signal (its `exitCode` stays null then). */
export function hasExited(child: ChildProcess) {
  return child.exitCode !== null || child.signalCode !== null
}

export function describeExit(exit: ChildExit) {
  return exit.signal === null ? `code ${String(exit.exitCode)}` : `signal ${exit.signal}`
}

/** How `child` ended: at once when it already has, else at its `exit` within `timeoutMs`. */
export async function waitForExit(child: ChildProcess, timeoutMs: number) {
  if (hasExited(child)) {
    const ended: ChildExit = { exitCode: child.exitCode, signal: child.signalCode }
    return ended
  }
  return new Promise<ChildExit>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Foreground host run did not exit within ${String(timeoutMs)} ms.`))
    }, timeoutMs)
    child.once('exit', (exitCode, signal) => {
      clearTimeout(timer)
      resolve({ exitCode, signal })
    })
  })
}

async function awaitForegroundRunning(
  launcherPath: string,
  env: NodeJS.ProcessEnv,
  child: ChildProcess,
) {
  const deadline = Date.now() + COMMAND_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (hasExited(child)) {
      throw new Error(
        `Foreground openwaggle host run exited early with ${describeExit({ exitCode: child.exitCode, signal: child.signalCode })}.`,
      )
    }
    if ((await readHostState(launcherPath, env)) === 'running') return
    await sleep(STATUS_POLL_INTERVAL_MS)
  }
  throw new Error(
    `Foreground openwaggle host run did not become ready within ${String(COMMAND_TIMEOUT_MS)} ms.`,
  )
}

export async function verifyForegroundHostRun(input: {
  readonly launcherPath: string
  readonly env: NodeJS.ProcessEnv
  readonly serviceHoldMs: number
}) {
  const child = spawn(input.launcherPath, ['host', 'run'], {
    env: input.env,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8')
  })
  try {
    await awaitForegroundRunning(input.launcherPath, input.env, child)
    if (input.serviceHoldMs > 0) await sleep(input.serviceHoldMs)
    if (hasExited(child) || (await readHostState(input.launcherPath, input.env)) !== 'running') {
      throw new Error(
        `Foreground openwaggle host run stopped before SIGTERM.\nstderr: ${stderr.trim()}`,
      )
    }
    child.kill('SIGTERM')
    const exit = await waitForExit(child, STOP_TIMEOUT_MS)
    if (exit.exitCode !== 0) {
      throw new Error(
        `Foreground openwaggle host run exited with ${describeExit(exit)} after SIGTERM (expected code 0).\nstderr: ${stderr.trim()}`,
      )
    }
  } finally {
    if (!hasExited(child)) {
      child.kill('SIGTERM')
      await waitForExit(child, STOP_TIMEOUT_MS).catch(() => {
        child.kill('SIGKILL')
      })
    }
  }
}
