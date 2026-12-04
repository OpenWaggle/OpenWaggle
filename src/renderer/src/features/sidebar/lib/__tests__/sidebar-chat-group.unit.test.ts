import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import { buildSidebarProjectGroups } from '../sidebar-project-groups'

function session(id: string, updatedAt: number, place: { project?: string; chat?: true }) {
  const summary: SessionSummary = {
    id: SessionId(id),
    title: id,
    projectPath: place.project ?? null,
    ...(place.chat ? { chatFolderPath: `/home/.openwaggle/chats/2026-11-12-${id}` } : {}),
    createdAt: 1,
    updatedAt,
    lastActiveNodeId: null,
    lastActiveBranchId: null,
  }
  return summary
}

describe('the sidebar Chats group (ADR 0075)', () => {
  const sessions = [
    session('older-chat', 10, { chat: true }),
    session('project-session', 30, { project: '/repo' }),
    session('newer-chat', 20, { chat: true }),
    session('pinned-chat', 40, { chat: true }),
    // A Session with no project and no Chat folder (a cutover one) is not a Chat.
    session('cutover', 50, {}),
  ]

  it('lists Chats apart from projects, newest first, with pinned ones hoisted', () => {
    const groups = buildSidebarProjectGroups({
      sessions,
      currentProjectPath: null,
      recentProjects: [],
      sortMode: 'recent',
      pinnedSessionIds: ['pinned-chat'],
    })

    expect(groups.chats.map((chat) => String(chat.id))).toEqual(['newer-chat', 'older-chat'])
    expect(groups.projects.map((group) => group.projectPath)).toEqual(['/repo'])
  })
})
