import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { scriptEnv } from '../support/env'
import { execFailure } from '../test-support/exec-failure'

const execFileAsync = promisify(execFile)

async function createSyntheticTarball(
  rootDir: string,
  version: string,
  arch: 'x64' | 'arm64',
  setupStub: string,
) {
  const folderName = `openwaggle-host-${version}-linux-${arch}`
  const stageDir = path.join(rootDir, 'stage')
  const bundleDir = path.join(stageDir, folderName)
  await fs.mkdir(path.join(bundleDir, 'bin'), { recursive: true })
  await fs.mkdir(path.join(bundleDir, 'app'), { recursive: true })
  await fs.writeFile(path.join(bundleDir, 'bin', 'openwaggle'), setupStub, { mode: 0o755 })
  await fs.writeFile(
    path.join(bundleDir, 'app', 'standalone.json'),
    JSON.stringify({ kind: 'standalone-host', version, platform: 'linux', arch }),
  )
  const tarballName = `${folderName}.tar.gz`
  const tarballPath = path.join(rootDir, tarballName)
  await execFileAsync('tar', ['-czf', tarballPath, '-C', stageDir, folderName])
  const bytes = await fs.readFile(tarballPath)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  return { tarballName, tarballPath, bytes, sha256 }
}

function tcpPortOf(server: http.Server) {
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('Server has no TCP address.')
  return address.port
}

describe('quick installer --server end-to-end install (ADR 0095)', () => {
  const cleanups: (() => Promise<void>)[] = []

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.()
    }
  })

  it('installs the standalone tarball end-to-end, verifies checksum, links current, and runs setup', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-server-e2e-'))
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }))
    const home = path.join(dir, 'home')
    const stubs = path.join(dir, 'stubs')
    const logFile = path.join(dir, 'calls.log')
    await fs.mkdir(home, { recursive: true })
    await fs.mkdir(stubs, { recursive: true })
    await fs.writeFile(
      path.join(stubs, 'uname'),
      '#!/bin/sh\n[ "$1" = "-s" ] && echo Linux || echo x86_64\n',
      { mode: 0o755 },
    )
    // The real flock where there is one (Linux); macOS has none, so the lock is taken as given.
    await fs.writeFile(
      path.join(stubs, 'flock'),
      `#!/bin/sh\nreal="$(PATH='${scriptEnv().PATH ?? ''}' command -v flock || true)"\n[ -n "$real" ] && exec "$real" "$@"\nexit 0\n`,
      { mode: 0o755 },
    )
    const { tarballName, bytes, sha256 } = await createSyntheticTarball(
      dir,
      '1.0.0-beta.60',
      'x64',
      `#!/bin/sh\nprintf 'standalone %s\\n' "$*" >> "${logFile}"\nexit "\${FAKE_SETUP_STATUS:-0}"\n`,
    )
    // Wraps curl to record the mode of the folder each download lands in
    const curlLog = path.join(dir, 'curl.log')
    const realCurl = (await execFileAsync('sh', ['-c', 'command -v curl'])).stdout.trim()
    await fs.writeFile(
      path.join(stubs, 'curl'),
      `#!/bin/sh
out=""
prev=""
for arg in "$@"; do
  [ "$prev" = "-o" ] && out="$arg"
  prev="$arg"
done
if [ -n "$out" ]; then
  printf '%s %s\\n' "$(ls -ld "$(dirname "$out")" | cut -c1-10)" "$out" >> "${curlLog}"
fi
exec "${realCurl}" "$@"
`,
      { mode: 0o755 },
    )
    let servedSha = sha256
    const server = http.createServer((req, res) => {
      const base = `http://127.0.0.1:${tcpPortOf(server)}`
      if (req.url === '/release') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            tag_name: 'v1.0.0-beta.60',
            assets: [
              { browser_download_url: `${base}/download/${tarballName}` },
              { browser_download_url: `${base}/download/SHA256SUMS.txt` },
            ],
          }),
        )
        return
      }
      if (req.url === `/download/${tarballName}`) {
        res.writeHead(200, { 'content-type': 'application/gzip' })
        res.end(bytes)
        return
      }
      if (req.url === '/download/SHA256SUMS.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.end(`${servedSha}  ${tarballName}\n`)
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const baseUrl = `http://127.0.0.1:${tcpPortOf(server)}`
    const env = {
      ...scriptEnv(),
      PATH: `${stubs}:${scriptEnv().PATH ?? ''}`,
      HOME: home,
      TMPDIR: dir,
      OPENWAGGLE_RELEASE_API_URL: `${baseUrl}/release`,
    }

    servedSha = 'f'.repeat(64)
    const tampered = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      { env },
    ).catch(execFailure)
    expect('code' in tampered ? tampered.code : 0).toBe(1)
    await expect(
      fs.access(path.join(home, '.local', 'lib', 'openwaggle', 'host')),
    ).rejects.toThrow()

    servedSha = sha256
    const ok = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      { env },
    )
    expect(ok.stdout).toContain('Checksum verified')
    expect(
      await fs.readlink(path.join(home, '.local', 'lib', 'openwaggle', 'host', 'current')),
    ).toBe('1.0.0-beta.60')
    expect(await fs.readFile(logFile, 'utf8')).toContain('standalone setup --yes --no-service')
    const shim = await fs.readFile(path.join(home, '.local', 'bin', 'openwaggle'), 'utf8')
    expect(shim).toContain('# Managed by OpenWaggle. Bundled CLI command.')
    expect(shim).toContain('host/current/bin/openwaggle')

    // The tarball downloads into a private 0700 folder that is removed on exit
    const tarballDownload = (await fs.readFile(curlLog, 'utf8'))
      .split('\n')
      .find((line) => line.endsWith(`/${tarballName}`))
    expect(tarballDownload).toBeDefined()
    const [downloadDirMode = '', downloadPath = ''] = tarballDownload?.split(' ') ?? []
    expect(downloadDirMode).toBe('drwx------')
    expect(path.dirname(downloadPath)).not.toBe(dir)
    await expect(fs.access(path.dirname(downloadPath))).rejects.toThrow()

    // An update refuses to replace a Host that did not confirm it stopped
    const launcher = path.join(
      home,
      '.local',
      'lib',
      'openwaggle',
      'host',
      'current',
      'bin',
      'openwaggle',
    )
    const timedOutLauncher = '#!/bin/sh\necho \'{"state": "timed-out"}\'\n'
    await fs.writeFile(launcher, timedOutLauncher, { mode: 0o755 })
    const timedOut = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      { env },
    ).catch(execFailure)
    expect('code' in timedOut ? timedOut.code : 0).toBe(1)
    expect(timedOut.stderr).toContain('did not stop in time')
    expect(await fs.readFile(launcher, 'utf8')).toBe(timedOutLauncher)

    const silentLauncher = '#!/bin/sh\nexit 0\n'
    await fs.writeFile(launcher, silentLauncher, { mode: 0o755 })
    const unconfirmed = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      { env },
    ).catch(execFailure)
    expect('code' in unconfirmed ? unconfirmed.code : 0).toBe(1)
    expect(unconfirmed.stderr).toContain('Could not confirm that the running Session Host stopped')
    expect(await fs.readFile(launcher, 'utf8')).toBe(silentLauncher)

    await fs.writeFile(launcher, '#!/bin/sh\necho \'{"state": "stopped"}\'\n', { mode: 0o755 })
    const stopped = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      { env },
    )
    expect(stopped.stdout).toContain('Checksum verified')
    expect(await fs.readFile(launcher, 'utf8')).toContain('standalone %s')

    // A setup that did not finish fails the install with its own exit status
    await fs.writeFile(launcher, '#!/bin/sh\necho \'{"state": "stopped"}\'\n', { mode: 0o755 })
    const setupFailed = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      { env: { ...env, FAKE_SETUP_STATUS: '8' } },
    ).catch(execFailure)
    expect('code' in setupFailed ? setupFailed.code : 0).toBe(8)
    expect(setupFailed.stderr).toContain('openwaggle setup did not finish (exit status 8)')
  })

  it('installs no tarball and configures the desktop app when OpenWaggle.AppImage is already installed', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-server-one-host-'))
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }))
    const home = path.join(dir, 'home')
    const stubs = path.join(dir, 'stubs')
    const appDir = path.join(home, '.local', 'lib', 'openwaggle')
    const logFile = path.join(dir, 'appimage.log')
    await fs.mkdir(appDir, { recursive: true })
    await fs.mkdir(stubs, { recursive: true })
    await fs.writeFile(
      path.join(stubs, 'uname'),
      '#!/bin/sh\n[ "$1" = "-s" ] && echo Linux || echo x86_64\n',
      { mode: 0o755 },
    )
    await fs.writeFile(
      path.join(appDir, 'OpenWaggle.AppImage'),
      `#!/bin/sh\nprintf 'appimage %s\\n' "$*" >> "${logFile}"\nexit "\${FAKE_SETUP_STATUS:-0}"\n`,
      { mode: 0o755 },
    )
    await fs.writeFile(path.join(appDir, 'version'), '1.0.0-beta.58\n')

    const env = {
      ...scriptEnv(),
      PATH: `${stubs}:${scriptEnv().PATH ?? ''}`,
      HOME: home,
      TMPDIR: dir,
    }
    const result = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      { env },
    )

    expect(result.stdout).toContain('one Session Host')
    expect(await fs.readFile(logFile, 'utf8')).toContain('appimage setup --yes --no-service')
    await expect(fs.access(path.join(appDir, 'host'))).rejects.toThrow()

    // The desktop app's setup status is the installer's, so a failed service install fails it
    const failed = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      { env: { ...env, FAKE_SETUP_STATUS: '1' } },
    ).catch(execFailure)
    expect('code' in failed ? failed.code : 0).toBe(1)
    expect(failed.stderr).toContain('openwaggle setup did not finish (exit status 1)')
    const unavailable = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      { env: { ...env, FAKE_SETUP_STATUS: '8' } },
    ).catch(execFailure)
    expect('code' in unavailable ? unavailable.code : 0).toBe(8)

    // A desktop app too old for setup is never asked to run it, and the error says to update it
    await fs.writeFile(path.join(appDir, 'version'), '1.0.0-beta.57\n')
    await fs.writeFile(logFile, '')
    const tooOld = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--server', '--yes', '--no-service'],
      { env },
    ).catch(execFailure)
    expect('code' in tooOld ? tooOld.code : 0).toBe(1)
    expect(tooOld.stderr).toContain('(version 1.0.0-beta.57) is too old')
    expect(tooOld.stderr).toContain(
      'curl -fsSL https://openwaggle.ai/install | bash` (without --server)',
    )
    expect(await fs.readFile(logFile, 'utf8')).not.toContain('setup')
  })
})
