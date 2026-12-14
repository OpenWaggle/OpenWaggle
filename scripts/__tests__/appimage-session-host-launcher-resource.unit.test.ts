import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import electronBuilderConfig from '../../electron-builder'
import { APPIMAGE_SESSION_HOST_LAUNCHER_NAME } from '../../src/main/host-main-file'
import { APPIMAGE_SESSION_HOST_LAUNCHER_RESOURCE } from '../../src/main/session-host/session-host-launch-command'
import {
  APPIMAGE_SESSION_HOST_LAUNCHER_SOURCE,
  appImageSessionHostLauncherSourcePath,
} from '../../src/main/test-support/appimage-session-host-launcher-source'

const EXECUTABLE_BITS = 0o111

describe("the AppImage Host launcher among the app's resources (ADR 0084)", () => {
  it('packages the script the launcher tests run, under the name the app reads', () => {
    expect(electronBuilderConfig.extraResources).toContainEqual({
      from: APPIMAGE_SESSION_HOST_LAUNCHER_SOURCE,
      to: APPIMAGE_SESSION_HOST_LAUNCHER_RESOURCE,
    })
    expect(path.resolve(__dirname, '..', '..', APPIMAGE_SESSION_HOST_LAUNCHER_SOURCE)).toBe(
      appImageSessionHostLauncherSourcePath,
    )
  })

  it('ships an executable sh script that names its process', () => {
    const script = readFileSync(appImageSessionHostLauncherSourcePath, 'utf8')

    expect(script.startsWith('#!/bin/sh\n')).toBe(true)
    expect(script).toContain(APPIMAGE_SESSION_HOST_LAUNCHER_NAME)
    expect(statSync(appImageSessionHostLauncherSourcePath).mode & EXECUTABLE_BITS).toBe(
      EXECUTABLE_BITS,
    )
  })
})
