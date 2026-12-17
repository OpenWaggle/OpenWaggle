import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  APPLE_AGREEMENT_LOG,
  HDIUTIL_ATTACH_LOG,
  RUNNER_OFFLINE_LOG,
  STAPLE_CONNECTION_LOST_LOG,
} from './macos-build-failure-fixtures'

const temporaryDirectories: string[] = []

function temporaryDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'macos-build-failure-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

describe('macOS build failure CLI', () => {
  function runCli(...args: string[]) {
    return spawnSync(process.execPath, ['scripts/macos-build-failure.ts', ...args], {
      cwd: process.cwd(),
      encoding: 'utf8',
    })
  }

  function writeLog(contents: string) {
    const logPath = path.join(temporaryDirectory(), 'electron-builder-mac.log')
    fs.writeFileSync(logPath, contents)
    return logPath
  }

  it('prints the reason and exits 0 for a transient runner failure', () => {
    const result = runCli(writeLog(HDIUTIL_ATTACH_LOG))
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('hdiutil hit a runner device error while building the DMG\n')
    expect(runCli(writeLog(RUNNER_OFFLINE_LOG)).stdout).toBe(
      'Notarization lost its connection to Apple\n',
    )
    expect(runCli(writeLog(STAPLE_CONNECTION_LOST_LOG)).stdout).toBe(
      'Stapling the notarization ticket lost its connection to Apple\n',
    )
  })

  it('exits 1 without a reason for any other failure', () => {
    const result = runCli(writeLog('⨯ The identity is not valid for code signing'))
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).not.toContain('::error')
  })

  it('puts the cause and the fix on the run page when Apple wants an agreement signed', () => {
    const result = runCli(writeLog(APPLE_AGREEMENT_LOG))
    expect(result.status).toBe(1)
    // The release step reads stdout as the reason to rebuild, so the annotation is on stderr.
    expect(result.stdout).toBe('')
    // On its own line: Node may print a warning about the script's module type before it.
    expect(result.stderr).toMatch(
      /^::error title=Apple refused to notarize\. Sign the developer agreement and then re-run failed jobs::.*A new version is not needed\.$/mu,
    )
  })

  it('exits 1 with usage when the log path is missing', () => {
    const result = runCli()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Usage: node scripts/macos-build-failure.ts')
  })
})

type ExecDmgbuildWithRetry = (
  file: string,
  args: readonly string[],
  artifactPath: string,
  options: object,
  baseDelayMs: number,
) => Promise<string>

/** Loads the retry helper from the patched dmg-builder that electron-builder actually uses. */
function loadExecDmgbuildWithRetry() {
  const rootRequire = createRequire(import.meta.url)
  const electronBuilderRequire = createRequire(rootRequire.resolve('electron-builder/package.json'))
  const appBuilderRequire = createRequire(
    electronBuilderRequire.resolve('app-builder-lib/package.json'),
  )
  const dmgUtil: unknown = appBuilderRequire('dmg-builder/out/dmgUtil')
  const candidate =
    typeof dmgUtil === 'object' && dmgUtil !== null && 'execDmgbuildWithRetry' in dmgUtil
      ? dmgUtil.execDmgbuildWithRetry
      : undefined
  if (typeof candidate !== 'function') {
    throw new Error('The installed dmg-builder is missing the OpenWaggle retry patch.')
  }
  return (async (...args) =>
    String(await Reflect.apply(candidate, undefined, args))) satisfies ExecDmgbuildWithRetry
}

// The shim is a POSIX shell script, and the patched helper only runs on macOS release builds.
describe.skipIf(process.platform === 'win32')('dmg-builder transient hdiutil retry patch', () => {
  let execDmgbuildWithRetry: ExecDmgbuildWithRetry
  let lockDirectory = ''

  // electron-builder's toolset lock lives in os.tmpdir() and is fixed when its module loads.
  // A private TMPDIR keeps these tests off the machine-wide lock that real builds share.
  beforeAll(() => {
    lockDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'macos-build-failure-lock-'))
    vi.stubEnv('TMPDIR', lockDirectory)
    execDmgbuildWithRetry = loadExecDmgbuildWithRetry()
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    fs.rmSync(lockDirectory, { recursive: true, force: true })
  })

  /** A dmgbuild stand-in that fails `failures` times with `message`, then succeeds. */
  function flakyDmgbuild(failures: number, message: string) {
    const directory = temporaryDirectory()
    const script = path.join(directory, 'dmgbuild')
    fs.writeFileSync(
      script,
      `#!/bin/sh
count=$(( $(cat "${directory}/calls" 2>/dev/null || echo 0) + 1 ))
echo "$count" > "${directory}/calls"
if [ "$count" -le ${failures} ]; then echo "${message}" >&2; exit 1; fi
echo built
`,
      { mode: 0o755 },
    )
    const artifactPath = path.join(directory, 'openwaggle.dmg')
    const calls = () => Number(fs.readFileSync(path.join(directory, 'calls'), 'utf8'))
    return { script, artifactPath, calls }
  }

  it('retries a transient hdiutil device error and removes the partial artifact', async () => {
    const dmgbuild = flakyDmgbuild(2, 'hdiutil: create failed - Device not configured')
    fs.writeFileSync(dmgbuild.artifactPath, 'partial')
    await expect(
      execDmgbuildWithRetry(dmgbuild.script, [], dmgbuild.artifactPath, {}, 0),
    ).resolves.toContain('built')
    expect(dmgbuild.calls()).toBe(3)
    expect(fs.existsSync(dmgbuild.artifactPath)).toBe(false)
  })

  it('gives up after five attempts', async () => {
    const dmgbuild = flakyDmgbuild(9, 'hdiutil: attach failed - Device not configured')
    await expect(
      execDmgbuildWithRetry(dmgbuild.script, [], dmgbuild.artifactPath, {}, 0),
    ).rejects.toThrow('hdiutil: attach failed - Device not configured')
    expect(dmgbuild.calls()).toBe(5)
  })

  it('does not retry other dmgbuild failures', async () => {
    const dmgbuild = flakyDmgbuild(1, 'hdiutil: create failed - No space left on device')
    await expect(
      execDmgbuildWithRetry(dmgbuild.script, [], dmgbuild.artifactPath, {}, 0),
    ).rejects.toThrow('No space left on device')
    expect(dmgbuild.calls()).toBe(1)
  })
})
