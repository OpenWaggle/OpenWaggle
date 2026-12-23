import { ParallelWaggleGroupId, SessionId } from '@shared/types/brand'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { SessionSummary } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { buildSidebarProjectGroups } from '../sidebar-project-groups'

const PROJECT = '/repo/current'

function session(id: string, projectPath: string | null, updatedAt: number) {
  return {
    id: SessionId(id),
    title: `Session ${id}`,
    projectPath,
    createdAt: 1,
    updatedAt,
    lastActiveNodeId: null,
    lastActiveBranchId: null,
    // A Chat owns a folder of its own and no project (ADR 0076).
    ...(projectPath === null ? { chatFolderPath: `/home/.openwaggle/chats/${id}` } : {}),
  } satisfies SessionSummary
}

function group(id: string, projectPath: string | null, updatedAt: number, memberIds: string[]) {
  return fromPartial<ParallelWaggleGroupSummary>({
    id: ParallelWaggleGroupId(id),
    title: `Group ${id}`,
    projectPath,
    updatedAt,
    members: memberIds.map((memberId) => ({ sessionId: SessionId(memberId) })),
  })
}

const sessions = [
  session('plain', PROJECT, 50),
  session('a1', PROJECT, 40),
  session('a2', PROJECT, 30),
  session('chat-1', null, 20),
  session('chat-a1', null, 10),
  session('chat-a2', null, 5),
]
const groups = [
  group('older', PROJECT, 10, ['a1', 'a2']),
  group('newer', PROJECT, 60, []),
  group('chats', null, 15, ['chat-a1', 'chat-a2']),
]

function build(sortMode: 'recent' | 'name' = 'recent') {
  return buildSidebarProjectGroups({
    sessions,
    currentProjectPath: PROJECT,
    recentProjects: [],
    sortMode,
    parallelWaggleGroups: groups,
  })
}

describe('buildSidebarProjectGroups Parallel Waggle groups (ADR 0100)', () => {
  it('lists a group as one row and leaves its members out of the project and Chat rows', () => {
    const result = build()
    const [project] = result.projects
    expect(project?.sessions.map((row) => String(row.id))).toEqual(['plain'])
    expect(result.chats.map((row) => String(row.id))).toEqual(['chat-1'])
  })

  it('files a group under its project, or with the Chats when it has none, newest first', () => {
    const result = build()
    expect(result.projects[0]?.parallelWaggleGroups.map((row) => String(row.id))).toEqual([
      'newer',
      'older',
    ])
    expect(result.chatParallelWaggleGroups.map((row) => String(row.id))).toEqual(['chats'])
  })

  it('sorts groups with the same mode as Sessions', () => {
    const [project] = build('name').projects
    expect(project?.parallelWaggleGroups.map((row) => row.title)).toEqual([
      'Group newer',
      'Group older',
    ])
  })

  it('keeps the members of a project for its roll-up, though no row lists them', () => {
    const [project] = build().projects
    expect(project?.parallelWaggleMemberSessions.map((row) => String(row.id))).toEqual(['a1', 'a2'])
    // The project-wide archive still reaches every Session the project owns.
    expect(project?.allSessions.map((row) => String(row.id))).toContain('a1')
  })
})
