import path from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { packagedResourcesDirectory } from '../packaged-resources'

function setResourcesPath(value: string | undefined) {
  const original = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
  Object.defineProperty(process, 'resourcesPath', { value, configurable: true })
  onTestFinished(() => {
    if (original) Object.defineProperty(process, 'resourcesPath', original)
    else Reflect.deleteProperty(process, 'resourcesPath')
  })
}

describe('packagedResourcesDirectory', () => {
  it("takes Electron's resources folder when Electron set one, whatever the app root", () => {
    const resources = path.resolve('/Applications/OpenWaggle.app/Contents/Resources')
    setResourcesPath(resources)
    expect(packagedResourcesDirectory(path.resolve('/elsewhere/app'))).toBe(resources)
  })

  it('takes the folder holding the app root in a Host that runs as plain Node', () => {
    setResourcesPath(undefined)
    const tarballRoot = path.resolve('/opt/openwaggle-host-1.0.0-linux-x64')
    expect(packagedResourcesDirectory(path.join(tarballRoot, 'app'))).toBe(tarballRoot)
  })
})
