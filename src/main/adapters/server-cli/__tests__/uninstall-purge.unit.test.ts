import { describe, expect, it, vi } from 'vitest'
import { runUninstallCli } from '../uninstall-cli'
import { createFakeServerSystem } from './server-cli.test-support'
import { makeDeps, makeTerminal } from './uninstall-cli.test-support'

const STANDALONE_LAUNCHER = '/home/ada/.local/lib/openwaggle/host/1.0.0/bin/openwaggle'
const KEPT_FILES = {
  '/home/ada/.openwaggle/memory/note.md': { content: 'note' },
  '/home/ada/.pi/agent/auth.json': { content: '{}' },
}

function standaloneInstall(userDataDir?: string) {
  return createFakeServerSystem({
    ...(userDataDir === undefined ? {} : { userDataDir }),
    files: {
      [STANDALONE_LAUNCHER]: { content: '#!/bin/sh\n', executable: true },
      '/home/ada/.config/openwaggle/settings.json': { content: '{}' },
      '/home/ada/.cache/openwaggle/blob': { content: 'cache' },
      ...KEPT_FILES,
    },
  })
}

describe('openwaggle uninstall --purge-data (ADR 0095)', () => {
  it('deletes the app data and cache folders after the Host stops, and keeps ~/.openwaggle and ~/.pi', async () => {
    const fake = standaloneInstall()
    let removedWhenStopped: readonly string[] = []
    const stopHost = vi.fn(async () => {
      removedWhenStopped = [...fake.removed]
      return 'stopped'
    })
    const { deps, stdout } = makeDeps(fake.system, {
      stopHost,
      openTerminal: () => makeTerminal(['y', 'y']),
    })

    expect(await runUninstallCli(['--purge-data'], deps)).toBe(0)

    expect(stopHost).toHaveBeenCalledWith({ ifIdle: false })
    expect(removedWhenStopped).toEqual([])
    expect(fake.removed).toContain('/home/ada/.config/openwaggle')
    expect(fake.removed).toContain('/home/ada/.cache/openwaggle')
    expect(fake.files.has('/home/ada/.config/openwaggle/settings.json')).toBe(false)
    expect(fake.files.has('/home/ada/.cache/openwaggle/blob')).toBe(false)
    for (const kept of Object.keys(KEPT_FILES)) expect(fake.files.has(kept)).toBe(true)
    expect(stdout()).toContain('Removed OpenWaggle app data and cache directories')
  })

  it('keeps the data the other install still uses, and says so in text and in --json', async () => {
    const appImage = '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage'
    const bothInstalled = () =>
      createFakeServerSystem({
        files: {
          [STANDALONE_LAUNCHER]: { content: '#!/bin/sh\n', executable: true },
          [appImage]: { content: 'appimage', executable: true },
          '/home/ada/.config/openwaggle/settings.json': { content: '{}' },
        },
      })

    const standalone = bothInstalled()
    const text = makeDeps(standalone.system)
    expect(await runUninstallCli(['--yes', '--purge-data'], text.deps)).toBe(0)
    expect(text.stdout()).toContain(
      'Kept OpenWaggle app data (--purge-data) because the desktop app',
    )
    expect(standalone.files.has('/home/ada/.config/openwaggle/settings.json')).toBe(true)

    const standaloneJson = makeDeps(bothInstalled().system)
    expect(await runUninstallCli(['--purge-data', '--json'], standaloneJson.deps)).toBe(0)
    expect(JSON.parse(standaloneJson.stdout())).toMatchObject({
      result: { target: 'standalone', dataPurged: false, dataKeptFor: 'desktop-app' },
    })

    const desktop = bothInstalled()
    const desktopJson = makeDeps(desktop.system)
    expect(await runUninstallCli(['--desktop', '--purge-data', '--json'], desktopJson.deps)).toBe(0)
    expect(JSON.parse(desktopJson.stdout())).toMatchObject({
      result: { target: 'desktop-app', dataPurged: false, dataKeptFor: 'standalone' },
    })
    expect(desktop.files.has('/home/ada/.config/openwaggle/settings.json')).toBe(true)

    // A purge with nothing left installed reports no kept data
    const alone = makeDeps(standaloneInstall().system)
    expect(await runUninstallCli(['--purge-data', '--json'], alone.deps)).toBe(0)
    expect(JSON.parse(alone.stdout()).result).not.toHaveProperty('dataKeptFor')
  })

  it('refuses an app data folder that holds more than OpenWaggle data, before anything is removed', async () => {
    for (const userDataDir of [
      '/',
      '/home',
      '/home/ada',
      '/home/ada/',
      '/home/ada/.pi',
      '',
      'data',
    ]) {
      const fake = standaloneInstall(userDataDir)
      const { deps, stopHost, stderr } = makeDeps(fake.system)

      expect(await runUninstallCli(['--yes', '--purge-data'], deps), userDataDir).toBe(1)

      expect(stderr()).toContain('Refusing to delete')
      expect(stopHost).not.toHaveBeenCalled()
      expect(fake.removed).toEqual([])
      expect(fake.files.has(STANDALONE_LAUNCHER)).toBe(true)
    }
  })

  it('says in its help that --yes stops only an idle Host and purges without asking', async () => {
    const { deps, stdout } = makeDeps(standaloneInstall().system)
    expect(await runUninstallCli(['--help'], deps)).toBe(0)
    expect(stdout()).toContain('host stop --update --if-idle')
    expect(stdout()).toContain('exits 6')
    expect(stdout()).toContain('With --yes or --json it deletes them')
  })
})
