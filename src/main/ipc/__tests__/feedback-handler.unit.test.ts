import os from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { harness, invoke, writeLogs } from './feedback-handler.test-harness'

describe('feedback:check-gh', () => {
  // Pins fix(ipc): answer feedback:check-gh when gh is missing or signed out. A failed `which` or
  // `gh auth status` failed the whole request instead of reporting gh unavailable.
  it.each([
    { which: false, auth: false, expected: { available: false, authenticated: false } },
    { which: true, auth: false, expected: { available: true, authenticated: false } },
    { which: true, auth: true, expected: { available: true, authenticated: true } },
  ])('reports gh $expected', async ({ which, auth, expected }) => {
    if (which) harness.replies.set('which gh', { stdout: '/usr/bin/gh\n' })
    if (auth) harness.replies.set('gh auth status', {})

    await expect(invoke('feedback:check-gh')).resolves.toEqual(expected)
    // gh never sees a token from the app's environment; it uses its own login.
    for (const { env } of harness.spawned) expect(env ?? {}).not.toHaveProperty('GH_TOKEN')
  })
})

describe('feedback:collect-diagnostics', () => {
  it.each<[NodeJS.Platform, string]>([
    ['darwin', 'macOS'],
    ['win32', 'Windows'],
    ['linux', 'Linux'],
    ['freebsd', 'freebsd'],
  ])('names %s as %s with the app version', async (platform, name) => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)

    await expect(invoke('feedback:collect-diagnostics')).resolves.toEqual({
      os: `${name} ${os.release()}`,
      appVersion: '0.1.0-test',
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      arch: process.arch,
    })
  })
})

describe('feedback:get-recent-logs', () => {
  it('returns nothing when the app has no log file', async () => {
    await expect(invoke('feedback:get-recent-logs', 50)).resolves.toBe('')
  })

  it('returns the last lines of the GUI and Session Host logs, redacted', async () => {
    await writeLogs(
      'gui start\ngui ready\ngui request Authorization: Bearer abcdef0123456789secret',
      'host start\nhost ready',
    )

    await expect(invoke('feedback:get-recent-logs', 2)).resolves.toBe(
      'gui ready\ngui request Authorization: Bearer [REDACTED_TOKEN]\n' +
        '--- Session Host (openwaggle-host-2026-11-11.log) ---\nhost start\nhost ready',
    )
  })

  it('returns the GUI log alone when the Session Host has no log', async () => {
    await writeLogs('gui start\ngui ready')

    await expect(invoke('feedback:get-recent-logs', 5)).resolves.toBe('gui start\ngui ready')
  })

  // #442 and #504: a Mac that slept for hours wrote the same three lines every 15 minutes, and the
  // last 100 lines held nothing else. Each repeated line is now kept once, at its latest place.
  it('keeps a repeated line once with its count, so older distinct lines still fit', async () => {
    const stalls = Array.from({ length: 40 }, (_, index) => {
      const minute = String(index).padStart(2, '0')
      return [
        `05:${minute}:56.404Z [session-host/renderer-bridge] Desktop main process event loop stalled; Session Host requests may have timed out. {"stalledMs":${995838 + index}}`,
        `05:${minute}:56.408Z [session-host/desktop-bridge] Desktop lease heartbeat failed; native fences remain held.`,
      ].join('\n')
    })
    await writeLogs(
      ['04:59:00.000Z [updater] Update downloaded {"version":"1.0.0-beta.43"}', ...stalls].join(
        '\n',
      ),
      '05:39:00.000Z [agent-run] Agent run ended with terminal error {"code":"connection-corrupted"}',
    )

    const logs = await invoke('feedback:get-recent-logs', 5)

    expect(logs).toBe(
      [
        '04:59:00.000Z [updater] Update downloaded {"version":"1.0.0-beta.43"}',
        '05:39:56.404Z [session-host/renderer-bridge] Desktop main process event loop stalled; Session Host requests may have timed out. {"stalledMs":995877} (and 39 more like it since 05:00:56.404Z)',
        '05:39:56.408Z [session-host/desktop-bridge] Desktop lease heartbeat failed; native fences remain held. (and 39 more like it since 05:00:56.408Z)',
        '--- Session Host (openwaggle-host-2026-11-11.log) ---',
        '05:39:00.000Z [agent-run] Agent run ended with terminal error {"code":"connection-corrupted"}',
      ].join('\n'),
    )
  })

  it('keeps lines that differ by a status code or version apart', async () => {
    await writeLogs(
      [
        '10:00:00.000Z [provider] Request failed {"status":429}',
        '10:01:00.000Z [updater] Update downloaded {"version":"1.0.0-beta.42"}',
        '10:02:00.000Z [provider] Request failed {"status":500}',
        '10:03:00.000Z [updater] Update downloaded {"version":"1.0.0-beta.43"}',
      ].join('\n'),
    )

    await expect(invoke('feedback:get-recent-logs', 10)).resolves.toBe(
      [
        '10:00:00.000Z [provider] Request failed {"status":429}',
        '10:01:00.000Z [updater] Update downloaded {"version":"1.0.0-beta.42"}',
        '10:02:00.000Z [provider] Request failed {"status":500}',
        '10:03:00.000Z [updater] Update downloaded {"version":"1.0.0-beta.43"}',
      ].join('\n'),
    )
  })

  it('replaces the home directory in the logs', async () => {
    await writeLogs(`12:00:00.000Z [attachments] failed {"path":"${os.homedir()}/Desktop/a.png"}`)

    await expect(invoke('feedback:get-recent-logs', 5)).resolves.toBe(
      '12:00:00.000Z [attachments] failed {"path":"~/Desktop/a.png"}',
    )
  })

  it('reads a log once when its name has no GUI stem to map to the Host', async () => {
    await writeLogs('only line', undefined, 'custom.log')

    await expect(invoke('feedback:get-recent-logs', 5)).resolves.toBe('only line')
  })
})
