import type { ChangeRequestFilePatch } from '@shared/types/change-request-hosted'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useLocalViewedFilesStore } from '@/features/diff-panel/components'
import { useViewedFiles } from '../use-viewed-files'

vi.mock('@/queries/change-request-page-sections', () => ({
  useChangeRequestViewedFiles: () => ({ outcome: null, readAt: 0, refreshing: false }),
}))

vi.mock('@/queries/change-request-page-writes', () => ({
  useChangeRequestWrite: () => ({ write: vi.fn() }),
}))

const MR_URL = 'https://gitlab.com/org/repo/-/merge_requests/9'

describe('useViewedFiles local persistence fallback', () => {
  beforeEach(() => {
    useLocalViewedFilesStore.setState({ entries: {} })
  })

  it('keeps unloaded viewed files as viewed across lazy patch loads and flags changed only when a loaded patch differs', () => {
    const initialPatches = new Map<string, ChangeRequestFilePatch>([
      ['src/a.ts', { path: 'src/a.ts', patch: '@@ -1 +1 @@\n-old\n+new\n', truncated: false }],
    ])

    const { result, rerender } = renderHook(
      ({ patches }: { readonly patches: ReadonlyMap<string, ChangeRequestFilePatch> }) =>
        useViewedFiles(MR_URL, false, patches),
      { initialProps: { patches: initialPatches } },
    )

    act(() => {
      result.current.toggle('src/a.ts', true)
    })
    expect(result.current.statusOf('src/a.ts')).toBe('viewed')
    expect(result.current.count).toBe(1)

    // Revisiting the MR before src/a.ts's patch is lazily fetched must NOT falsely flag 'changed'.
    rerender({ patches: new Map() })
    expect(result.current.statusOf('src/a.ts')).toBe('viewed')
    expect(result.current.count).toBe(1)

    // Once a modified patch arrives, status flips to 'changed' and drops from viewed count.
    rerender({
      patches: new Map([
        ['src/a.ts', { path: 'src/a.ts', patch: '@@ -1 +1 @@\n-old\n+newer\n', truncated: false }],
      ]),
    })
    expect(result.current.statusOf('src/a.ts')).toBe('changed')
    expect(result.current.count).toBe(0)
  })
})
