import { fromPartial } from '@total-typescript/shoehorn'
import { Effect } from 'effect'
import {
  ChildProcessSpawner,
  type ChildProcessSpawner as ChildProcessSpawnerShape,
} from 'effect/process/ChildProcessSpawner'
import { describe, expect, it } from 'vitest'
import {
  makePlaywrightBrowserInstaller,
  parsePlaywrightInstallPlan,
  playwrightDownloadHostRefusal,
} from '../playwright-browser-installer'

function installer(environment: Readonly<Record<string, string>>) {
  let spawned = 0
  const spawner = fromPartial<ChildProcessSpawnerShape['Service']>({
    spawn: () =>
      Effect.sync(() => {
        spawned += 1
      }).pipe(Effect.andThen(Effect.die('the fake spawns nothing'))),
  })
  const made = makePlaywrightBrowserInstaller({
    runtime: { executable: () => '/node', environment: (value) => value },
    cliPath: '/playwright-core/cli.js',
    browsersPath: '/host-browser/browsers',
    stagingPath: '/host-browser/downloads',
    environment,
  }).pipe(Effect.provideService(ChildProcessSpawner, spawner))
  return { made, spawned: () => spawned }
}

describe("Playwright's installer for the Host browser", () => {
  it('refuses a download mirror that is not https, before it runs anything', async () => {
    const { made, spawned } = installer({ PLAYWRIGHT_DOWNLOAD_HOST: 'http://mirror.example' })

    const error = await Effect.runPromise(
      Effect.flip(Effect.flatMap(made, (browser) => browser.install(() => undefined))),
    )

    expect(error.message).toContain('PLAYWRIGHT_DOWNLOAD_HOST is http://mirror.example')
    expect(error.message).toContain('https://')
    expect(spawned()).toBe(0)
  })

  it('accepts an https mirror, a mirror on this machine, or none', () => {
    expect(playwrightDownloadHostRefusal({})).toBeNull()
    expect(
      playwrightDownloadHostRefusal({ PLAYWRIGHT_DOWNLOAD_HOST: 'https://mirror.example/pw' }),
    ).toBeNull()
    expect(
      playwrightDownloadHostRefusal({ PLAYWRIGHT_DOWNLOAD_HOST: 'http://127.0.0.1:8080' }),
    ).toBeNull()
    expect(
      playwrightDownloadHostRefusal({ PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST: 'ftp://mirror.example' }),
    ).toContain('PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST')
    expect(playwrightDownloadHostRefusal({ PLAYWRIGHT_DOWNLOAD_HOST: 'mirror.example' })).toContain(
      'https://',
    )
  })
})

describe("Playwright's install plan for the Host browser", () => {
  const TITLE = 'Chrome Headless Shell 159.0.8154.6 (playwright chromium-headless-shell v1255)'

  it("names the folder this platform's archive unpacks, from its download URL", () => {
    const plan = parsePlaywrightInstallPlan(
      [
        TITLE,
        '  Install location:    /host-browser/browsers/chromium_headless_shell-1255',
        '  Download url:        https://mirror.example/builds/cft/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip',
        '',
        'FFmpeg (playwright ffmpeg v1013)',
        '  Install location:    /host-browser/browsers/ffmpeg-1013',
        '  Download url:        https://cdn.playwright.dev/builds/ffmpeg/1013/ffmpeg-linux.zip',
      ].join('\n'),
    )

    expect(plan).toEqual({
      title: TITLE,
      directory: '/host-browser/browsers/chromium_headless_shell-1255',
      executableFolder: 'chrome-headless-shell-linux64',
    })
  })

  it('names the arm64 Linux folder, the layout of the Chrome for Testing archive', () => {
    const plan = parsePlaywrightInstallPlan(
      [
        TITLE,
        '  Install location:    /host-browser/browsers/chromium_headless_shell-1255',
        '  Download url:        https://cdn.playwright.dev/builds/cft/159.0.8154.6/linux-arm64/chrome-headless-shell-linux-arm64.zip',
      ].join('\n'),
    )

    expect(plan?.executableFolder).toBe('chrome-headless-shell-linux-arm64')
  })

  it('names no folder where Playwright has no build for this platform', () => {
    const plan = parsePlaywrightInstallPlan(
      `${TITLE}\n  Install location:    /host-browser/browsers/chromium_headless_shell-1255\n\n`,
    )

    expect(plan?.executableFolder).toBeNull()
  })
})
