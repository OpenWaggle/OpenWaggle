import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  gitState,
  openPath,
  renderHub,
  setupSessionSummaryHubHarness,
  useGit,
} from './session-summary-hub.test-harness'

const CHAT_FOLDER = '/home/me/.openwaggle/chats/2026-11-12-split-the-rent-chat0001'

const CHAT: SessionDetail = {
  id: SessionId('session-1'),
  title: 'Split the rent',
  projectPath: null,
  chatFolderPath: CHAT_FOLDER,
  messages: [],
  createdAt: 1000,
  updatedAt: 1000,
}

describe('Session Summary in a Chat (ADR 0076)', () => {
  beforeEach(() => {
    setupSessionSummaryHubHarness()
    useGit.mockReturnValue(gitState({ workingPath: null, repositoryPath: null, status: null }))
  })

  it('opens the Chat folder as its working folder', async () => {
    renderHub({ activeSession: CHAT })

    fireEvent.click(await screen.findByRole('button', { name: 'Environment actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open working folder' }))

    expect(openPath).toHaveBeenCalledWith(CHAT_FOLDER)
  })
})
