import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runInstallerBlock } from '../test-support/installer-blocks'

function tcpPortOf(server: http.Server) {
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('Server has no TCP address.')
  return address.port
}

describe('quick installer --server release checks and root handoff (ADR 0095)', () => {
  const cleanups: (() => Promise<void>)[] = []

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.()
    }
  })

  it('refuses root server installs unless --allow-root is passed and offers useradd + sudo -u interactively', async () => {
    const refused = await runInstallerBlock(['SERVER INSTALL'], 'refuse_root_server_install 0 ""')
    expect('code' in refused ? refused.code : 0).toBe(1)
    expect(refused.stderr).toContain('Refusing to install the standalone Session Host as root')

    const allowed = await runInstallerBlock(['SERVER INSTALL'], 'refuse_root_server_install 0 "1"')
    expect('code' in allowed ? allowed.code : 0).toBe(0)

    const regular = await runInstallerBlock(
      ['SERVER INSTALL'],
      'refuse_root_server_install 1000 ""',
    )
    expect('code' in regular ? regular.code : 0).toBe(0)

    const nonInteractive = await runInstallerBlock(
      ['RELEASE RESOLUTION', 'RELEASE VERIFICATION', 'SERVER INSTALL'],
      'handle_root_server_install 0 "" "1" "scripts/install.sh" --server --yes',
    )
    expect('code' in nonInteractive ? nonInteractive.code : 0).toBe(1)

    const badRoot = await runInstallerBlock(['SERVER INSTALL'], 'is_valid_linux_username root')
    expect('code' in badRoot ? badRoot.code : 0).toBe(1)
    const badChars = await runInstallerBlock(['SERVER INSTALL'], 'is_valid_linux_username "../bad"')
    expect('code' in badChars ? badChars.code : 0).toBe(1)
    const goodName = await runInstallerBlock(
      ['SERVER INSTALL'],
      'is_valid_linux_username openwaggle',
    )
    expect('code' in goodName ? goodName.code : 0).toBe(0)

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-root-handoff-'))
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }))
    const stubs = path.join(dir, 'stubs')
    const systemdDir = path.join(dir, 'systemd')
    const logFile = path.join(dir, 'root.log')
    const promptFile = path.join(dir, 'prompt.txt')
    const fakeScript = path.join(dir, 'install.sh')
    const idMarker = path.join(dir, 'user-created')
    await fs.mkdir(stubs, { recursive: true })
    await fs.mkdir(systemdDir, { recursive: true })
    await fs.writeFile(promptFile, 'y\nwaggle-svc\n')
    await fs.writeFile(fakeScript, '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 })
    await fs.writeFile(
      path.join(stubs, 'id'),
      `#!/bin/sh
if [ "$1" = "-u" ] && [ "$2" = "waggle-svc" ]; then
  if [ -f "${idMarker}" ]; then echo 1001; exit 0; fi
  exit 1
fi
echo 0
`,
      { mode: 0o755 },
    )
    await fs.writeFile(
      path.join(stubs, 'useradd'),
      `#!/bin/sh\ntouch "${idMarker}"\nprintf 'useradd %s\\n' "$*" >> "${logFile}"\nexit 0\n`,
      { mode: 0o755 },
    )
    await fs.writeFile(
      path.join(stubs, 'loginctl'),
      `#!/bin/sh\nprintf 'loginctl %s\\n' "$*" >> "${logFile}"\nexit 0\n`,
      { mode: 0o755 },
    )
    await fs.writeFile(
      path.join(stubs, 'sudo'),
      `#!/bin/sh\nprintf 'sudo %s\\n' "$*" >> "${logFile}"\nexit 0\n`,
      { mode: 0o755 },
    )

    const handoff = await runInstallerBlock(
      ['RELEASE RESOLUTION', 'RELEASE VERIFICATION', 'SERVER INSTALL'],
      `PATH="${stubs}:$PATH" OPENWAGGLE_SYSTEMD_DIR="${systemdDir}" OPENWAGGLE_INSTALL_PROMPT_INPUT="${promptFile}" OPENWAGGLE_REEXEC_TMPDIR="${dir}" OPENWAGGLE_CHANNEL="beta" handle_root_server_install 0 "" "" "${fakeScript}" --server --no-service`,
    )
    expect('code' in handoff ? handoff.code : 0).toBe(20)
    const calls = await fs.readFile(logFile, 'utf8')
    expect(calls).toContain('useradd -m -s')
    expect(calls).toContain('waggle-svc')
    expect(calls).toContain('loginctl enable-linger waggle-svc')
    expect(calls).toContain('XDG_RUNTIME_DIR=/run/user/1001')
    expect(calls).toContain('DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1001/bus')
    expect(calls).toContain('OPENWAGGLE_CHANNEL=beta')
    expect(calls).toContain('--server --no-service')

    // HTTPS download helper forces HTTPS-only protocols and redirects
    const curlCapture = await runInstallerBlock(
      ['RELEASE RESOLUTION', 'RELEASE VERIFICATION'],
      'curl_with_retry() { printf "%s\\n" "$*"; }\ncurl_release_download "https://example.com/a.tar.gz" -fsSL -o /tmp/a',
    )
    expect(curlCapture.stdout).toContain('--proto =https --proto-redir =https')

    // `bash install.sh` copies the installer it runs from, by its relative path. A piped
    // installer has an empty BASH_SOURCE, so it downloads the installer and never copies a
    // same-named file from the working folder
    const curlLog = path.join(dir, 'curl.log')
    await fs.writeFile(
      path.join(stubs, 'curl'),
      `#!/bin/sh\nprintf 'curl %s\\n' "$*" >> "${curlLog}"\nexit 0\n`,
      { mode: 0o755 },
    )
    const handoffFrom = (scriptSource: string) =>
      runInstallerBlock(
        ['RELEASE RESOLUTION', 'RELEASE VERIFICATION', 'SERVER INSTALL'],
        `cd "${dir}"; PATH="${stubs}:$PATH" OPENWAGGLE_SYSTEMD_DIR="${systemdDir}" OPENWAGGLE_INSTALL_PROMPT_INPUT="${promptFile}" OPENWAGGLE_REEXEC_TMPDIR="${dir}" OPENWAGGLE_INSTALL_SCRIPT_URL="https://openwaggle.example/install" handle_root_server_install 0 "" "" "${scriptSource}" --server --no-service`,
      )
    const local = await handoffFrom('install.sh')
    expect('code' in local ? local.code : 0).toBe(20)
    await expect(fs.access(curlLog)).rejects.toThrow()

    await fs.writeFile(path.join(dir, 'bash'), '#!/bin/sh\necho not-the-installer\n')
    const piped = await handoffFrom('')
    expect('code' in piped ? piped.code : 0).toBe(20)
    expect(await fs.readFile(curlLog, 'utf8')).toContain('https://openwaggle.example/install')
  })

  it('tracks the version each release check arrived in and gates future checks by release version', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-check-versions-'))
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }))
    const artifact = path.join(dir, 'openwaggle-host-1.0.0-linux-x64.tar.gz')
    await fs.writeFile(artifact, 'payload')
    const sha = createHash('sha256').update('payload').digest('hex')
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end(`${sha}  openwaggle-host-1.0.0-linux-x64.tar.gz\n`)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const baseUrl = `http://127.0.0.1:${tcpPortOf(server)}`
    const releaseJson = JSON.stringify({
      tag_name: 'v1.0.0',
      assets: [{ browser_download_url: `${baseUrl}/SHA256SUMS.txt` }],
    })

    const v1 = await runInstallerBlock(
      ['RELEASE RESOLUTION', 'RELEASE VERIFICATION'],
      `fail_future_check() { printf 'future check ran\\n' >&2; return 1; }
       RELEASE_CHECKS+=("2.0.0:future-attestation:fail_future_check")
       verify_release_artifact "$1" "$2" "$3" "$4" "v1.0.0"`,
      [releaseJson, artifact, 'openwaggle-host-1.0.0-linux-x64.tar.gz', baseUrl],
    )
    expect('code' in v1 ? v1.code : 0).toBe(0)

    const v2 = await runInstallerBlock(
      ['RELEASE RESOLUTION', 'RELEASE VERIFICATION'],
      `fail_future_check() { printf 'future check ran\\n' >&2; return 1; }
       RELEASE_CHECKS+=("2.0.0:future-attestation:fail_future_check")
       verify_release_artifact "$1" "$2" "$3" "$4" "v2.0.0"`,
      [releaseJson, artifact, 'openwaggle-host-1.0.0-linux-x64.tar.gz', baseUrl],
    )
    expect('code' in v2 ? v2.code : 0).toBe(1)
    expect(v2.stderr).toContain('future check ran')
    await expect(fs.access(artifact)).rejects.toThrow()
  })

  it('enforces HTTPS except for loopback test API overrides', async () => {
    const https = await runInstallerBlock(
      ['RELEASE VERIFICATION'],
      'release_url_is_allowed "https://github.com/a.tar.gz" ""',
    )
    expect('code' in https ? https.code : 0).toBe(0)

    const insecureRemote = await runInstallerBlock(
      ['RELEASE VERIFICATION'],
      'release_url_is_allowed "http://evil.example/a.tar.gz" "http://127.0.0.1:9999/rel"',
    )
    expect('code' in insecureRemote ? insecureRemote.code : 0).toBe(1)

    const loopbackAllowed = await runInstallerBlock(
      ['RELEASE VERIFICATION'],
      'release_url_is_allowed "http://127.0.0.1:9999/a.tar.gz" "http://127.0.0.1:9999/rel"',
    )
    expect('code' in loopbackAllowed ? loopbackAllowed.code : 0).toBe(0)

    // Only a loopback host followed by a port, a path or the end counts as loopback
    const loopback = await runInstallerBlock(
      ['RELEASE VERIFICATION'],
      'for url in "$@"; do if is_loopback_http_url "$url"; then echo "yes $url"; else echo "no $url"; fi; done',
      [
        'http://127.0.0.1:9999/rel',
        'http://localhost',
        'http://[::1]:8080/',
        'http://127.0.0.1:80@evil.example/',
        'http://localhost:80@evil.example/a.tar.gz',
        'http://localhost.evil.example/',
        'http://127.0.0.1#@evil.example/',
      ],
    )
    expect(loopback.stdout.trim().split('\n')).toEqual([
      'yes http://127.0.0.1:9999/rel',
      'yes http://localhost',
      'yes http://[::1]:8080/',
      'no http://127.0.0.1:80@evil.example/',
      'no http://localhost:80@evil.example/a.tar.gz',
      'no http://localhost.evil.example/',
      'no http://127.0.0.1#@evil.example/',
    ])
  })

  it('fails closed on missing SHA256SUMS.txt, missing entry, or checksum mismatch and deletes the download', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-server-verify-'))
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }))
    const artifact = path.join(dir, 'openwaggle-host-1.0.0-linux-x64.tar.gz')
    await fs.writeFile(artifact, 'payload-bytes')
    const wrongSums = `${'0'.repeat(64)}  openwaggle-host-1.0.0-linux-x64.tar.gz\n`

    let sumsBody = wrongSums
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end(sumsBody)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const baseUrl = `http://127.0.0.1:${tcpPortOf(server)}`

    const missingAsset = await runInstallerBlock(
      ['RELEASE RESOLUTION', 'RELEASE VERIFICATION'],
      'verify_release_artifact "$1" "$2" "$3" "$4"',
      [
        '{"tag_name":"v1.0.0","assets":[]}',
        artifact,
        'openwaggle-host-1.0.0-linux-x64.tar.gz',
        baseUrl,
      ],
    )
    expect('code' in missingAsset ? missingAsset.code : 0).toBe(1)
    expect(missingAsset.stderr).toContain('does not include SHA256SUMS.txt')
    await expect(fs.access(artifact)).rejects.toThrow()

    await fs.writeFile(artifact, 'payload-bytes')
    const releaseJson = JSON.stringify({
      tag_name: 'v1.0.0',
      assets: [{ browser_download_url: `${baseUrl}/SHA256SUMS.txt` }],
    })
    const mismatch = await runInstallerBlock(
      ['RELEASE RESOLUTION', 'RELEASE VERIFICATION'],
      'verify_release_artifact "$1" "$2" "$3" "$4"',
      [releaseJson, artifact, 'openwaggle-host-1.0.0-linux-x64.tar.gz', baseUrl],
    )
    expect('code' in mismatch ? mismatch.code : 0).toBe(1)
    expect(mismatch.stderr).toContain('Checksum mismatch')
    await expect(fs.access(artifact)).rejects.toThrow()

    await fs.writeFile(artifact, 'payload-bytes')
    const validSha = createHash('sha256').update('payload-bytes').digest('hex')
    sumsBody = `${validSha}  openwaggle-host-1.0.0-linux-x64.tar.gz\n`
    const valid = await runInstallerBlock(
      ['RELEASE RESOLUTION', 'RELEASE VERIFICATION'],
      'verify_release_artifact "$1" "$2" "$3" "$4"',
      [releaseJson, artifact, 'openwaggle-host-1.0.0-linux-x64.tar.gz', baseUrl],
    )
    expect('code' in valid ? valid.code : 0).toBe(0)
  })
})
