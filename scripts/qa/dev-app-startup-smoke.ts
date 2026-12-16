// A process of its own: it installs the main process's platform services before any main module
// it loads reads them (ADR 0083), as start-electron-qa.ts and the other launchers run no composition root.
import '../../src/main/install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { managedCliShimContent } from '../../src/main/services/cli-shim-content'
import { resolveLocalSessionHostPaths } from '../../src/main/session-host/local-session-paths'
import {
  type LiveQaLifecycleState,
  runLiveQaProfileLifecycle,
} from './live-session-orchestration-lifecycle'
import { electronExecutablePath, withoutRunAsNode } from '../run-electron-dev'
import { bunExecutable } from '../support/node-runtime'
import type { RunProcessOptions } from './bounded-child-process'
import { launchGui, runJsonCli, waitForHost } from './live-session-orchestration-support'
import { isInvokedDirectly } from '../support/direct-invocation'

/**
 * Starts the development app the way a contributor does, with `bun run dev` (which runs the
 * script with Bun's own shell on Windows), on a throwaway profile and home folder, and checks that
 * its Session Host starts and answers the CLI. The app runs hidden (automation mode) with the mock
 * keychain, and the Host is drained and the profile removed afterwards.
 */

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const HOST_START_TIMEOUT_MS = 300_000
const HOST_ANSWER_TIMEOUT_MS = 60_000
const POLL_INTERVAL_MS = 500
const EXECUTABLE_FILE_MODE = 0o700
const DEV_CLI_SHIM = 'openwaggle-dev-cli'
const INHERITED_IDENTITY_PREFIX = /^(OPENWAGGLE|PI)_/iu

function electronSwitches(platform: NodeJS.Platform) {
  return ['--use-mock-keychain', ...(platform === 'linux' ? ['--password-store=basic'] : [])]
}

/**
 * The command and arguments that run `bun run dev` as a contributor's shell would. Bun takes the
 * first `--` as the end of its own options, so the second one reaches electron-vite, which passes
 * the switches after it to Electron. Bun is an executable on every OS, so no shell is needed.
 */
export function devAppLaunchCommand(
  platform: NodeJS.Platform = process.platform,
  bun: string = bunExecutable(),
) {
  return { command: bun, args: ['run', 'dev', '--', '--', ...electronSwitches(platform)] }
}

export function devAppEnvironment(
  userDataRoot: string,
  baseEnvironment: NodeJS.ProcessEnv = process.env,
) {
  const home = path.join(userDataRoot, 'home')
  // Bun needs the caller's environment, but not an OpenWaggle or Pi Session's identity: an agent
  // shell's markers make the CLI refuse to run, and its user data folder is not this profile's.
  const inherited = Object.fromEntries(
    Object.entries(withoutRunAsNode(baseEnvironment)).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && !INHERITED_IDENTITY_PREFIX.test(entry[0]),
    ),
  )
  return {
    ...inherited,
    HOME: home,
    USERPROFILE: home,
    PI_CODING_AGENT_DIR: path.join(home, '.pi', 'agent'),
    OPENWAGGLE_AUTOMATION: '1',
    OPENWAGGLE_DISABLE_SINGLE_INSTANCE: '1',
    OPENWAGGLE_USER_DATA_DIR: userDataRoot,
  }
}

/**
 * The development CLI is Electron run on the project. On Linux it goes through the managed shim,
 * which moves the CLI's output to a descriptor Electron does not write its own logs to.
 */
async function developmentCli(userDataRoot: string, platform: NodeJS.Platform) {
  const executable = electronExecutablePath(PROJECT_ROOT)
  const viaShim = platform === 'linux'
  if (viaShim) {
    const content = managedCliShimContent({
      platform,
      homeDirectory: userDataRoot,
      executablePath: executable,
      appPath: PROJECT_ROOT,
    })
    await fs.writeFile(path.join(userDataRoot, DEV_CLI_SHIM), content, {
      mode: EXECUTABLE_FILE_MODE,
    })
  }
  const leading = [...(viaShim ? [] : [PROJECT_ROOT]), ...electronSwitches(platform)]
  const runCli: typeof runJsonCli = (command, env, args, options?: RunProcessOptions) =>
    runJsonCli(command, env, [...leading, ...args], options)
  return { executable: viaShim ? path.join(userDataRoot, DEV_CLI_SHIM) : executable, runCli }
}

async function exists(filePath: string) {
  return fs.access(filePath).then(
    () => true,
    () => false,
  )
}

/** Waits for the database only a running Session Host creates, so the CLI cannot start one. */
async function waitForGuiStartedHost(
  databasePath: string,
  gui: NonNullable<LiveQaLifecycleState['gui']>,
) {
  const deadline = Date.now() + HOST_START_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (gui.child.exitCode !== null || gui.child.signalCode !== null) {
      throw new Error('`bun run dev` exited before its Session Host started.')
    }
    if (await exists(databasePath)) return
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
  throw new Error('The development app did not start its Session Host in time.')
}

export async function verifyDevAppStartup(userDataRoot: string) {
  const state: LiveQaLifecycleState = { gui: null, guiLogs: [], passed: false }
  const platform = process.platform
  await runLiveQaProfileLifecycle({
    userDataRoot,
    state,
    run: async () => {
      const environment = devAppEnvironment(userDataRoot)
      await fs.mkdir(environment.HOME, { recursive: true })
      const launch = devAppLaunchCommand(platform)
      state.gui = await launchGui(launch.command, environment, launch.args)
      state.guiLogs.push(state.gui.logs)
      await waitForGuiStartedHost(
        resolveLocalSessionHostPaths({ userDataRoot }).databasePath,
        state.gui,
      )
      const cli = await developmentCli(userDataRoot, platform)
      await waitForHost(cli.executable, environment, {
        runCli: cli.runCli,
        timeoutMs: HOST_ANSWER_TIMEOUT_MS,
      })
      if (state.gui.child.exitCode !== null || state.gui.child.signalCode !== null) {
        throw new Error('`bun run dev` exited while its Session Host was answering.')
      }
      state.passed = true
    },
  })
}

async function main() {
  const userDataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-dev-startup-'))
  await verifyDevAppStartup(userDataRoot)
  // Cleanup keeps only the drained Host's ownership lock, which nothing holds open any more.
  await fs.rm(userDataRoot, { recursive: true, force: true }).catch((error: unknown) => {
    console.warn(`Could not remove ${userDataRoot}:`, error)
  })
  console.log('development app startup smoke passed')
}

if (isInvokedDirectly(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
