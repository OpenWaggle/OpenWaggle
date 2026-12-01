/**
 * packaged-app:smoke's native probe: the bundle of scripts/native-load-probe.ts, run by the packaged
 * Electron as Node against the packaged `app.asar`, which loads the native modules and starts the
 * app's worker entries from the asar (scripts/native-parser-probe.ts).
 */
import { execFile as execFileCallback } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { buildNativeLoadProbe, nativeLoadProbeBundlePath } from './native-load-probe-bundle'
import * as workerEntriesProbe from './native-parser-probe'
import { nodeRuntime } from './support/node-runtime'

const execFile = promisify(execFileCallback)

/** The probe's native module checks, before its worker entry stages. */
const NATIVE_MODULES_PROBE_TIMEOUT_MS = 30_000
const EXEC_MAX_BUFFER_BYTES = 10_000_000

export function packagedPtyProbeInvocation(
  appPath: string,
  asarPath: string,
  projectRoot: string = process.cwd(),
  platform: NodeJS.Platform = process.platform,
  nodeExecutable: string = nodeRuntime().execPath,
) {
  const executablePath =
    platform === 'darwin'
      ? path.join(appPath, 'Contents', 'MacOS', 'OpenWaggle')
      : path.join(appPath, platform === 'win32' ? 'OpenWaggle.exe' : 'openwaggle')
  return {
    command: executablePath,
    // The packaged Electron cannot load TypeScript, so it runs the probe's bundle.
    args: [
      nativeLoadProbeBundlePath(projectRoot, platform),
      ...['electron', asarPath, nodeExecutable, 'runtime'],
      ...workerEntriesProbe.packagedWorkerEntriesProbeArgs(asarPath, projectRoot, platform),
    ],
    // Past every stage's own deadline, so a slow stage fails with the probe's message.
    timeoutMs: NATIVE_MODULES_PROBE_TIMEOUT_MS + workerEntriesProbe.WORKER_ENTRIES_PROBE_TIMEOUT_MS,
  }
}

export async function runPackagedPtyProbe(appPath: string, asarPath: string) {
  await buildNativeLoadProbe(process.cwd())
  const invocation = packagedPtyProbeInvocation(appPath, asarPath)
  await execFile(invocation.command, invocation.args, {
    cwd: process.cwd(),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    maxBuffer: EXEC_MAX_BUFFER_BYTES,
    timeout: invocation.timeoutMs,
  })
}
