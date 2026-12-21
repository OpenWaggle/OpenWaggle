import { describe, expect, it, vi } from 'vitest'
import type { ExtensionBrokerTransport } from '../index.js'
import { extensionSqliteDatabaseNameProblem } from '../internal/broker-schemas-sqlite.js'
import { createExtensionBrokerSdk } from '../testing.js'

const IDENTITY = {
  extensionId: 'obsidian-memory',
  contributionId: 'openwaggle.trusted-main',
} as const

describe('sdk.sqlite database names', () => {
  it.each(['con', 'PRN', 'aux', 'nul', 'com1', 'COM9', 'lpt1', 'LPT9', 'con.v2', 'aux.index'])(
    'refuses %s, a name Windows reserves for a device, before it reaches the Host',
    async (name) => {
      const transport = vi.fn<ExtensionBrokerTransport>()
      const sdk = createExtensionBrokerSdk(transport, IDENTITY)

      await expect(sdk.sqlite?.open(name)).rejects.toMatchObject({
        name: 'ExtensionCapabilityError',
        code: 'invalid-payload',
        capability: 'openwaggle.sqlite',
        method: 'open',
      })
      expect(transport).not.toHaveBeenCalled()
    },
  )

  it.each(['console', 'com10', 'lpt0', 'auxiliary', 'notes.con', 'vault-index'])(
    'still takes %s, which Windows does not reserve',
    (name) => {
      expect(extensionSqliteDatabaseNameProblem(name)).toBe(true)
    },
  )
})
