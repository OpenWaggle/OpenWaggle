import type { GitChangeStats } from '@shared/types/git'
import { create } from 'zustand'

/**
 * Published rollup totals for a Session's default `All` diff scope (Queen + unarchived Workers +
 * open/draft Linked change requests). Header and Session Summary read this store when present so
 * all three surfaces report identical totals without pulling diff-panel or change-request modules
 * into the initial renderer chunk.
 */
interface SessionDiffRollupState {
  readonly bySessionId: Readonly<Record<string, GitChangeStats>>
  readonly setRollupCounts: (sessionId: string, stats: GitChangeStats | null) => void
}

function statsEqual(left: GitChangeStats | undefined, right: GitChangeStats | null) {
  if (right === null) return left === undefined
  return (
    left !== undefined &&
    left.additions === right.additions &&
    left.deletions === right.deletions &&
    left.filesChanged === right.filesChanged
  )
}

export const useSessionDiffRollupStore = create<SessionDiffRollupState>()((set) => ({
  bySessionId: {},
  setRollupCounts: (sessionId, stats) =>
    set((state) => {
      if (statsEqual(state.bySessionId[sessionId], stats)) return state
      if (stats === null) {
        const { [sessionId]: _removed, ...rest } = state.bySessionId
        return { bySessionId: rest }
      }
      return { bySessionId: { ...state.bySessionId, [sessionId]: stats } }
    }),
}))
