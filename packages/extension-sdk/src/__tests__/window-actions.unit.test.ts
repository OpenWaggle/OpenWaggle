import { describe, expect, it, vi } from 'vitest'
import type { ExtensionSdkInvoke } from '../index.js'
import {
  createExtensionBrokerSdkFromInvoke,
  createExtensionMainBrokerSdkFromInvoke,
} from '../testing.js'

const invoke = vi.fn<ExtensionSdkInvoke>()

describe('openWaggle.actions.chooseFolder', () => {
  it('asks the host the frame runs in, and never the capability broker', async () => {
    const chooseFolder = vi.fn(async () => ({ path: '/Users/me/Vault' }))
    const sdk = createExtensionBrokerSdkFromInvoke(invoke, { chooseFolder })

    await expect(
      sdk.openWaggle.actions.chooseFolder({ title: 'Choose the vault', defaultPath: '/Users/me' }),
    ).resolves.toEqual({ path: '/Users/me/Vault' })
    expect(chooseFolder).toHaveBeenCalledWith({
      title: 'Choose the vault',
      defaultPath: '/Users/me',
    })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('fails in a trusted.main module, which has no window', async () => {
    const sdk = createExtensionMainBrokerSdkFromInvoke(invoke)

    await expect(sdk.openWaggle.actions.chooseFolder()).rejects.toThrow(
      'OpenWaggle folder dialog is not available in this extension host context.',
    )
    expect(invoke).not.toHaveBeenCalled()
  })
})
