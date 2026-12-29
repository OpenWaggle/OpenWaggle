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
    })

    expect(options).toEqual([
      {
        path: '/work/empty-z',
        label: 'empty-z',
        isCurrent: true,
        activeCount: 0,
        pinnedCount: 0,
      },
      {
        path: '/work/active-a',
        label: 'active-a',
        isCurrent: false,
        activeCount: 1,
        pinnedCount: 0,
      },
      {
        path: '/work/active-b',
        label: 'active-b',
        isCurrent: false,
        activeCount: 1,
        pinnedCount: 0,
      },
      {
        path: '/work/empty-a',
        label: 'Alpha Empty',
        isCurrent: false,
        activeCount: 0,
        pinnedCount: 0,
      },
      {
        path: '/work/pinned-only',
        label: 'pinned-only',
        isCurrent: false,
        activeCount: 0,
        pinnedCount: 1,
      },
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
    })

    expect(options).toEqual([
      {
        path: '/work/waggle',
        label: 'waggle',
        isCurrent: false,
        activeCount: 1,
        pinnedCount: 0,
      },
      {
        path: '/work/workers-only',
        label: 'workers-only',
        isCurrent: false,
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
