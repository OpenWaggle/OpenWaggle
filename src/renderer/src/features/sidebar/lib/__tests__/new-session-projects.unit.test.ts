import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import {
  buildNewSessionProjectOptions,
  filterNewSessionProjects,
  matchesNewChatOption,
} from '../new-session-projects'

function makeSession(id: string, projectPath: string | null) {
  return {
    id: SessionId(id),
    title: `Session ${id}`,
    projectPath,
    createdAt: 1,
    updatedAt: 2,
  } satisfies SessionSummary
}

describe('buildNewSessionProjectOptions', () => {
  it('lists every known project (active and 0-session hidden) with current first, then active, then hidden', () => {
    const options = buildNewSessionProjectOptions({
      recentProjects: ['/work/empty-z', '/work/active-b', '/work/empty-a', '/work/pinned-only'],
      currentProjectPath: '/work/empty-z',
      sessions: [
        makeSession('s1', '/work/active-b'),
        makeSession('s2', '/work/active-a'),
        makeSession('s3', '/work/pinned-only'),
        makeSession('c1', null),
      ],
      pinnedSessionIds: ['s3'],
      parallelWaggleGroups: [],
      projectDisplayNames: { '/work/empty-a': 'Alpha Empty' },
      draftProjectPath: null,
    })

    expect(options).toEqual([
      {
        path: '/work/empty-z',
        label: 'empty-z',
        isCurrent: true,
        activeCount: 0,
        pinnedCount: 0,
        hiddenInSidebar: true,
      },
      {
        path: '/work/active-a',
        label: 'active-a',
        isCurrent: false,
        activeCount: 1,
        pinnedCount: 0,
        hiddenInSidebar: false,
      },
      {
        path: '/work/active-b',
        label: 'active-b',
        isCurrent: false,
        activeCount: 1,
        pinnedCount: 0,
        hiddenInSidebar: false,
      },
      {
        path: '/work/empty-a',
        label: 'Alpha Empty',
        isCurrent: false,
        activeCount: 0,
        pinnedCount: 0,
        hiddenInSidebar: true,
      },
      {
        path: '/work/pinned-only',
        label: 'pinned-only',
        isCurrent: false,
        activeCount: 0,
        pinnedCount: 1,
        hiddenInSidebar: true,
      },
    ])
  })

  it('filters by label or path and matches the No project chat option on chat terms', () => {
    const options = buildNewSessionProjectOptions({
      recentProjects: ['/work/alpha', '/work/beta'],
      currentProjectPath: null,
      sessions: [],
      pinnedSessionIds: [],
      parallelWaggleGroups: [],
      projectDisplayNames: { '/work/alpha': 'Main App' },
      draftProjectPath: null,
    })

    expect(filterNewSessionProjects(options, 'main').map((option) => option.path)).toEqual([
      '/work/alpha',
    ])
    expect(filterNewSessionProjects(options, 'beta').map((option) => option.path)).toEqual([
      '/work/beta',
    ])
    expect(matchesNewChatOption('')).toBe(true)
    expect(matchesNewChatOption('chat')).toBe(true)
    expect(matchesNewChatOption('no proj')).toBe(true)
    expect(matchesNewChatOption('alpha')).toBe(false)
  })
})
