import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { peerFileOf, peerFileSource } from '../vite/main-lazy-module-peer-files'

const ROOT = path.resolve('/repo')
const PEERS = {
  files: ['src/main/logger.ts', 'src/main/platform/platform-services.ts'],
  slot: '/repo/src/main/adapters/memory/memory-vault-module-peers.ts',
  slotExport: 'memoryVaultPeer',
}

describe("a lazy module's peer files", () => {
  it('names the listed file a resolved module is, and no other', () => {
    expect(peerFileOf(PEERS, path.join(ROOT, 'src/main/logger.ts'), ROOT)).toBe(
      'src/main/logger.ts',
    )
    expect(peerFileOf(PEERS, path.join(ROOT, 'src/main/logger-format.ts'), ROOT)).toBeNull()
  })

  it('matches an id written with the other separator, as Windows paths are compared', () => {
    const id = path.join(ROOT, 'src/main/platform/platform-services.ts').replaceAll('/', '\\')
    expect(peerFileOf(PEERS, id, ROOT)).toBe('src/main/platform/platform-services.ts')
  })

  it('stands in with the module the main bundle handed over', () => {
    expect(peerFileSource(PEERS, 'src/main/logger.ts')).toBe(
      'module.exports = require("/repo/src/main/adapters/memory/memory-vault-module-peers.ts").memoryVaultPeer("src/main/logger.ts");\n',
    )
  })
})
