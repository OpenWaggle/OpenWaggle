import path from 'node:path'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { typedHandleMock, showOpenDialogMock } = vi.hoisted(() => ({
  typedHandleMock: vi.fn(),
  showOpenDialogMock: vi.fn(),
}))

vi.mock('../../desktop-shell/desktop-windows', () => ({
  desktopWindows: { fromSurface: () => null },
}))
vi.mock('../../desktop-shell/dialogs', () => ({
  desktopDialogs: { showOpenDialog: showOpenDialogMock },
}))
vi.mock('../typed-ipc', () => ({ hostHandle: vi.fn(), typedHandle: typedHandleMock }))

import { registerMemoryHandlers } from '../memory-handler'

const VAULT = path.resolve('/Users/ana/Vault')

function selectFolder(chosen: string) {
  showOpenDialogMock.mockResolvedValue({ canceled: false, filePaths: [chosen] })
  const call = typedHandleMock.mock.calls.find(
    (candidate: readonly unknown[]) => candidate[0] === 'memory:select-folder',
  )
  const handler: unknown = call?.[1]
  if (typeof handler !== 'function') throw new Error('Expected memory:select-folder')
  const result: Promise<unknown> = Effect.runPromise(
    handler({ sender: {} }, { kind: 'in-vault', vault: VAULT }),
  )
  return result
}

describe('choosing a folder inside the vault (PR #650 review)', () => {
  beforeEach(() => {
    typedHandleMock.mockReset()
    showOpenDialogMock.mockReset()
    registerMemoryHandlers()
  })

  // `relative.startsWith('..')` read a folder named `..notes` as outside the vault.
  it('accepts a folder whose name starts with two dots', async () => {
    await expect(selectFolder(path.join(VAULT, '..notes'))).resolves.toBe('..notes')
    await expect(selectFolder(path.join(VAULT, 'Journal', '..old'))).resolves.toBe('Journal/..old')
  })

  it('refuses the vault itself and a folder beside or above it', async () => {
    for (const chosen of [VAULT, path.resolve('/Users/ana/Other'), path.resolve('/Users/ana')]) {
      await expect(selectFolder(chosen)).rejects.toThrow('Choose a folder inside your vault.')
    }
  })
})
