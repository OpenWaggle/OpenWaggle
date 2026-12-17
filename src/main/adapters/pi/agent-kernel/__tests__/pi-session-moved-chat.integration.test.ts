import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SessionManager } from '@earendil-works/pi-coding-agent'
import type { SessionDetail } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { piSessionFileField } from '../pi-session-file-field'
import { createSessionManagerForSession, resolveSessionWorkingPath } from '../session-manager'

/**
 * What the Pi session of a Chat does when the person moves it to a project (ADR 0076): its next
 * Run opens the same Pi file, with the project as its folder.
 */

const PI_SESSION_ID = '0199b1c2-0000-7000-8000-00000000c4a7'

let home = ''
let chatFolder = ''
let project = ''

function appendUserMessage(manager: SessionManager, text: string) {
  manager.appendMessage({ role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() })
}

function userTexts(manager: SessionManager) {
  return manager
    .buildSessionContext()
    .messages.flatMap((message) =>
      message.role === 'user' && Array.isArray(message.content)
        ? message.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
        : [],
    )
}

function fileHeaderCwd(sessionFile: string) {
  const [header] = readFileSync(sessionFile, 'utf8').trim().split('\n')
  const parsed: unknown = JSON.parse(header ?? '{}')
  return typeof parsed === 'object' && parsed !== null && 'cwd' in parsed ? parsed.cwd : undefined
}

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-moved-chat-')))
  chatFolder = path.join(home, '.openwaggle', 'chats', '2026-12-04-why-is-login-slow-c4a7')
  project = path.join(home, 'projects', 'gosafe')
  await fs.mkdir(chatFolder, { recursive: true })
  await fs.mkdir(project, { recursive: true })
  vi.stubEnv('HOME', home)
  vi.stubEnv('PI_CODING_AGENT_DIR', path.join(home, '.pi', 'agent'))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.rm(home, { recursive: true, force: true })
})

describe('the Pi session of a Chat moved to a project', () => {
  it('continues the same Pi file in the project folder, with the earlier conversation', async () => {
    const chat = fromPartial<SessionDetail>({
      projectPath: null,
      chatFolderPath: chatFolder,
      workspaceKind: 'local',
      piSessionId: PI_SESSION_ID,
      messages: [],
    })
    const inChat = await createSessionManagerForSession(chat, await resolveSessionWorkingPath(chat))
    appendUserMessage(inChat, 'Why is gosafe login slow?')
    const chatFile = inChat.getSessionFile()
    if (!chatFile) throw new Error('The Chat Run wrote no Pi file.')

    const moved = fromPartial<SessionDetail>({
      projectPath: project,
      workspaceKind: 'local',
      piSessionId: PI_SESSION_ID,
      piSessionCwd: chatFolder,
      ...piSessionFileField(chatFile),
      messages: [],
    })
    const workingPath = await resolveSessionWorkingPath(moved)
    const inProject = await createSessionManagerForSession(moved, workingPath)
    appendUserMessage(inProject, 'Fix it here.')

    expect(workingPath).toBe(project)
    expect(inProject.getCwd()).toBe(project)
    expect(inProject.getSessionId()).toBe(PI_SESSION_ID)
    // The same file, still filed under the Chat folder and headed with it: Pi does not rewrite it.
    expect(inProject.getSessionFile()).toBe(chatFile)
    expect(fileHeaderCwd(chatFile)).toBe(chatFolder)
    expect(userTexts(inProject)).toEqual(['Why is gosafe login slow?', 'Fix it here.'])
  })
})
