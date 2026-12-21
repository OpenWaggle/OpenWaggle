import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PlatformServicesLive } from '../../../platform/platform-services'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  commandLineSwitches,
  makeNodeBuildIdentity,
  STANDALONE_BUILD_MARKER,
} from '../node-build-identity'

function identity(appRoot: string, argv: readonly string[] = []) {
  return Effect.runPromise(
    makeNodeBuildIdentity({ appRoot, argv }).pipe(Effect.provide(PlatformServicesLive)),
  )
}

describe('the Host build identity outside Electron (ADR 0090)', () => {
  it('reads the version of the install root package.json, as app.getVersion() does', async () => {
    const directory = await temporaryTestDirectory('node-build-identity-')
    await writeFile(path.join(directory, 'package.json'), '{"version":"1.2.3-beta.4"}')

    const read = await identity(directory)

    expect(read.version()).toBe('1.2.3-beta.4')
    expect(read.isPackaged()).toBe(false)
  })

  it('is packaged when it runs from the app archive', async () => {
    const directory = await temporaryTestDirectory('node-build-identity-')
    const archive = path.join(directory, 'app.asar')
    await mkdir(archive)
    await writeFile(path.join(archive, 'package.json'), '{"version":"2.0.0"}')

    expect((await identity(archive)).isPackaged()).toBe(true)
  })

  // ADR 0095: the standalone Session Host for Linux servers has no archive around its root.
  it('is packaged when its install root carries the standalone marker', async () => {
    const directory = await temporaryTestDirectory('node-build-identity-')
    await writeFile(path.join(directory, 'package.json'), '{"version":"2.0.0"}')
    await writeFile(path.join(directory, STANDALONE_BUILD_MARKER), '{}')

    expect((await identity(directory)).isPackaged()).toBe(true)
  })

  it('fails with the file it could not read', async () => {
    const directory = await temporaryTestDirectory('node-build-identity-')

    await expect(identity(directory)).rejects.toThrow(
      `The Host could not read its version from ${path.join(directory, 'package.json')}.`,
    )
  })

  it('reads switches as Electron does, up to the end of options', () => {
    const switches = commandLineSwitches([
      '--openwaggle-startup-timings',
      '--password-store=basic',
      '--',
      '--not-a-switch',
    ])
    expect(switches.hasSwitch('openwaggle-startup-timings')).toBe(true)
    expect(switches.getSwitchValue('openwaggle-startup-timings')).toBe('')
    expect(switches.getSwitchValue('password-store')).toBe('basic')
    expect(switches.hasSwitch('not-a-switch')).toBe(false)
  })
})
