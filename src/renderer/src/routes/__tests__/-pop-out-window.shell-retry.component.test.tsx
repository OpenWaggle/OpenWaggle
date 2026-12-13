import { SessionId } from '@shared/types/brand'
import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import type { WindowRole } from '@shared/window-role-argument'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { guardPopOutNavigation } from '../-pop-out-window'

/*
 * The pop-out's page and its shell load together. When only the shell's chunk fails, the next
 * navigation boots again, and the drafts the page already started must not start a second time: a
 * second sync would file the drafts twice and answer every close request twice.
 */
const POPPED_OUT = SessionId('popped-out')

const shell = vi.hoisted(() => ({ attempts: 0 }))
const ipc = vi.hoisted(() => ({
  readSessionPopOutDrafts: vi.fn<() => Promise<SessionDraftHandover | null>>(async () => null),
  onSessionPopOutDraftsRequested: vi.fn(() => () => undefined),
}))

vi.mock('@/shell', () => ({
  loadPopOutShell: async () => {
    shell.attempts += 1
    if (shell.attempts === 1) throw new Error('Failed to fetch the pop-out shell chunk')
    return (_sessionId: SessionId, chat: ReactNode) => chat
  },
}))
vi.mock('../-pop-out-chat-view', () => ({ PopOutChatView: () => null }))
vi.mock('@/shared/lib/window-role', () => {
  const role: WindowRole = { kind: 'pop-out', sessionId: SessionId('popped-out') }
  return { windowRole: () => role, popOutSessionId: () => role.sessionId }
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

const navigation = {
  location: {
    pathname: `/sessions/${POPPED_OUT}`,
    search: {},
    searchStr: '',
    href: `/sessions/${POPPED_OUT}`,
  },
  preload: false,
}

it('starts the drafts once when the shell chunk fails once and the boot is tried again', async () => {
  const guard = guardPopOutNavigation(POPPED_OUT)

  await expect(guard(navigation)).rejects.toThrow('Failed to fetch the pop-out shell chunk')
  await guard(navigation)

  expect(shell.attempts).toBe(2)
  expect(ipc.readSessionPopOutDrafts).toHaveBeenCalledOnce()
  expect(ipc.onSessionPopOutDraftsRequested).toHaveBeenCalledOnce()
})
