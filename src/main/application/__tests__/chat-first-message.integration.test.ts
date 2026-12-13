import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { chatFoldersRoot } from '../../services/chat-folder-path'
import {
  attachThroughHost,
  chatFolderOf,
  createChatThroughHost,
  exists,
  installChatFolderHost,
} from './chat-folder-host.test-support'

/**
 * A new Chat starts from any first message a Session in a project takes (ADR 0076). One of
 * attachments alone has no text: the Host refused it before any Chat existed, so the file never
 * reached a Chat folder.
 */

const { state } = vi.hoisted(() => ({ state: { userDataDir: '' } }))

vi.mock('electron', () => ({
  app: { getPath: () => state.userDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

const host = installChatFolderHost(state)

describe('A Chat started by a message of attachments alone', () => {
  it('exists with its Chat folder, and the attached file is copied into the folder', async () => {
    const downloads = path.join(host.root, 'Downloads')
    await fs.mkdir(downloads)
    const lease = path.join(downloads, 'lease.pdf')
    await fs.writeFile(lease, 'lease terms')

    const chat = await createChatThroughHost('')
    const folder = chatFolderOf(chat)
    await attachThroughHost(chat.id, lease)

    expect(chat).toMatchObject({ projectPath: null, title: 'New session' })
    expect(path.dirname(folder)).toBe(chatFoldersRoot())
    expect(path.basename(folder)).toMatch(/^\d{4}-\d{2}-\d{2}-chat-[0-9a-f]{8}$/)
    expect(await fs.readFile(path.join(folder, 'lease.pdf'), 'utf8')).toBe('lease terms')
    expect(await exists(lease)).toBe(true)
  })
})
