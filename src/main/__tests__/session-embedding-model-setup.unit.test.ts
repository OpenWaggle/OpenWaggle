import path from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
  SESSION_EMBEDDING_MODEL,
  SESSION_EMBEDDING_MODEL_RESOURCE_DIRECTORY,
} from '../adapters/multilingual-e5-session-embedding-model'
import {
  resolveSessionEmbeddingModelDirectories,
  SESSION_EMBEDDING_MODEL_DOWNLOAD_DIRECTORY,
} from '../session-embedding-model-setup'
import { bindHostShellIdentityForTest } from '../test-support/host-shell-bindings'

function setResourcesPath(value: string | undefined) {
  const original = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
  Object.defineProperty(process, 'resourcesPath', { value, configurable: true })
  onTestFinished(() => {
    if (original) Object.defineProperty(process, 'resourcesPath', original)
    else Reflect.deleteProperty(process, 'resourcesPath')
  })
}

describe('session-embedding-model-setup', () => {
  it('resolves downloadDirectory lazily from host-shell userData', () => {
    let currentUserData = path.resolve('/tmp/openwaggle-initial-profile')
    bindHostShellIdentityForTest({
      isPackaged: false,
      appRoot: path.resolve('/tmp/openwaggle-repo'),
      userData: () => currentUserData,
    })

    const directories = resolveSessionEmbeddingModelDirectories()
    expect(directories.downloadDirectory()).toBe(
      path.join(
        currentUserData,
        ...SESSION_EMBEDDING_MODEL_DOWNLOAD_DIRECTORY,
        SESSION_EMBEDDING_MODEL.revision,
      ),
    )

    currentUserData = path.resolve('/tmp/openwaggle-relocated-profile')
    expect(directories.downloadDirectory()).toBe(
      path.join(
        currentUserData,
        ...SESSION_EMBEDDING_MODEL_DOWNLOAD_DIRECTORY,
        SESSION_EMBEDDING_MODEL.revision,
      ),
    )
  })

  it.each([
    {
      name: 'packaged Electron build with process.resourcesPath',
      isPackaged: true,
      resourcesPath: path.resolve('/Applications/OpenWaggle.app/Contents/Resources'),
      appRoot: path.resolve('/Applications/OpenWaggle.app/Contents/Resources/app.asar'),
      expectedBundled: path.join(
        path.resolve('/Applications/OpenWaggle.app/Contents/Resources'),
        SESSION_EMBEDDING_MODEL_RESOURCE_DIRECTORY,
      ),
    },
    {
      name: 'standalone Node Host with undefined process.resourcesPath (ADR 0095)',
      isPackaged: true,
      resourcesPath: undefined,
      appRoot: path.resolve('/opt/openwaggle-host-1.0.0-linux-x64/app'),
      expectedBundled: path.join(
        path.resolve('/opt/openwaggle-host-1.0.0-linux-x64'),
        SESSION_EMBEDDING_MODEL_RESOURCE_DIRECTORY,
      ),
    },
    {
      name: 'unpackaged development checkout',
      isPackaged: false,
      resourcesPath: undefined,
      appRoot: path.resolve('/workspace/OpenWaggle'),
      expectedBundled: path.join(
        path.resolve('/workspace/OpenWaggle'),
        'build',
        SESSION_EMBEDDING_MODEL_RESOURCE_DIRECTORY,
      ),
    },
  ] as const)(
    'resolves bundledDirectory for a $name via host-shell bindings',
    ({ isPackaged, resourcesPath, appRoot, expectedBundled }) => {
      setResourcesPath(resourcesPath)
      bindHostShellIdentityForTest({
        isPackaged,
        appRoot,
        userData: () => path.resolve('/tmp/openwaggle-profile'),
      })

      expect(resolveSessionEmbeddingModelDirectories().bundledDirectory).toBe(expectedBundled)
    },
  )
})
