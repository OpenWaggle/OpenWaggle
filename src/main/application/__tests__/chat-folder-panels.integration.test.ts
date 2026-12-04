import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  chatFolderOf,
  createChatThroughHost,
  installChatFolderHost,
  moveChatToProject,
} from './chat-folder-host.test-support'

/**
 * A Chat's Files panel and composer `@` search read its folder through the Host's workspace
 * authorization, as a project's do (ADR 0075). No project is opened for it.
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

describe('Reading a Chat folder from its panels', () => {
  it('authorizes the Chat folder the Session works in, though no project is open', async () => {
    const chat = await createChatThroughHost('Plan the vegetable garden')
    const folder = chatFolderOf(chat)
    await fs.writeFile(path.join(folder, 'beds.md'), '# Beds')
    const [{ runAppEffect }, { authorizeHostUiWorkspaceProject }] = await Promise.all([
      import('../../runtime'),
      import('../workspace-project-authorization'),
    ])

    await expect(runAppEffect(authorizeHostUiWorkspaceProject(folder))).resolves.toBe(folder)
  })

  it('authorizes the Chat folder a Session owns after it moved to a project, for its Files button', async () => {
    const chat = await createChatThroughHost('Why is the login slow')
    const folder = chatFolderOf(chat)
    const project = path.join(host.root, 'gosafe')
    await fs.mkdir(project)
    await moveChatToProject(chat.id, project)
    const [{ runAppEffect }, { authorizeHostUiWorkspaceProject }] = await Promise.all([
      import('../../runtime'),
      import('../workspace-project-authorization'),
    ])

    await expect(runAppEffect(authorizeHostUiWorkspaceProject(folder))).resolves.toBe(folder)
  })

  it('refuses a folder no Session works in', async () => {
    const chat = await createChatThroughHost('Plan the vegetable garden')
    const stranger = path.join(path.dirname(chatFolderOf(chat)), 'not-a-chat')
    await fs.mkdir(stranger)
    const [{ runAppEffect }, { authorizeHostUiWorkspaceProject }] = await Promise.all([
      import('../../runtime'),
      import('../workspace-project-authorization'),
    ])

    await expect(runAppEffect(authorizeHostUiWorkspaceProject(stranger))).rejects.toThrow(
      'not authorized',
    )
  })
})
