import { SessionId } from '@shared/types/brand'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { SessionSummary } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import {
  buildNewSessionProjectOptions,
  filterNewSessionProjects,
  matchesNewChatOption,
} from '../new-session-projects'

function makeSession(
  id: string,
  projectPath: string | null,
  overrides: Partial<SessionSummary> = {},
) {
  return {
    id: SessionId(id),
    title: `Session ${id}`,
    projectPath,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  } satisfies SessionSummary
}

describe('buildNewSessionProjectOptions', () => {
  it('lists every known project, favorites first, each group by Project use, the open project unhoisted', () => {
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
      // A favorite no longer among the ten recent projects is still listed.
      favoriteProjects: ['/work/pinned-only', '/work/starred-old'],
      projectUse: [
        { projectPath: '/work/active-b', sessionCount: 3, lastSessionAt: 10 },
        { projectPath: '/work/active-a', sessionCount: 3, lastSessionAt: 20 },
        { projectPath: '/work/empty-a', sessionCount: 1, lastSessionAt: 5 },
        { projectPath: '/work/starred-old', sessionCount: 2, lastSessionAt: 1 },
      ],
    })

    expect(
      options.map(({ path, label, isCurrent, isFavorite, activeCount, pinnedCount }) => [
        path,
        label,
        isCurrent,
        isFavorite,
        activeCount,
        pinnedCount,
      ]),
    ).toEqual([
      // Favorites: the more used one first.
      ['/work/starred-old', 'starred-old', false, true, 0, 0],
      ['/work/pinned-only', 'pinned-only', false, true, 0, 1],
      // Equal counts: the most recent Session first.
      ['/work/active-a', 'active-a', false, false, 1, 0],
      ['/work/active-b', 'active-b', false, false, 1, 0],
      ['/work/empty-a', 'Alpha Empty', false, false, 0, 0],
      // Unused, the open project included: by name.
      ['/work/empty-z', 'empty-z', true, false, 0, 0],
    ])
  })

  it('excludes unpinned Workers and counts each Parallel Waggle group once', () => {
    const group = fromPartial<ParallelWaggleGroupSummary>({
      id: 'pw-1',
      projectPath: '/work/waggle',
      members: [{ sessionId: SessionId('m1') }, { sessionId: SessionId('m2') }],
    })
    const options = buildNewSessionProjectOptions({
      recentProjects: ['/work/workers-only', '/work/waggle'],
      currentProjectPath: null,
      sessions: [
        makeSession('w1', '/work/workers-only', {
          lineage: {
            role: 'worker',
            hiveRootSessionId: SessionId('q1'),
            directWorkerCount: 0,
            activeDirectWorkerCount: 0,
          },
        }),
        makeSession('w2', '/work/workers-only', {
          lineage: {
            role: 'worker',
            hiveRootSessionId: SessionId('q1'),
            directWorkerCount: 0,
            activeDirectWorkerCount: 0,
          },
        }),
        makeSession('m1', '/work/waggle'),
        makeSession('m2', '/work/waggle'),
      ],
      pinnedSessionIds: ['w2'],
      parallelWaggleGroups: [group],
      projectDisplayNames: {},
      favoriteProjects: [],
      projectUse: [],
    })

    expect(options).toEqual([
      {
        path: '/work/waggle',
        label: 'waggle',
        isCurrent: false,
        isFavorite: false,
        activeCount: 1,
        pinnedCount: 0,
      },
      {
        path: '/work/workers-only',
        label: 'workers-only',
        isCurrent: false,
        isFavorite: false,
        activeCount: 0,
        pinnedCount: 1,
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
      favoriteProjects: [],
      projectUse: [],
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
