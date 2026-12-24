import type { ParallelWaggleMemberId } from '@shared/types/brand'
import { useEffect, useRef } from 'react'

/**
 * Where focus goes when a Keep confirmation is cancelled: back to the Keep button of its member.
 * The bar held focus and unmounts on Cancel, and the Fused result's Keep, hidden while the bar was
 * open, is mounted again by the time `keepMemberId` clears. `root` holds the Overview, whose Keep
 * buttons carry `data-keep-member`.
 */
export function useKeepCancelFocus(keepMemberId: ParallelWaggleMemberId | undefined) {
  const root = useRef<HTMLDivElement>(null)
  const cancelled = useRef<ParallelWaggleMemberId | null>(null)
  useEffect(() => {
    const memberId = cancelled.current
    if (keepMemberId !== undefined || memberId === null) return
    cancelled.current = null
    const buttons = root.current?.querySelectorAll<HTMLElement>('[data-keep-member]') ?? []
    ;[...buttons].find((button) => button.dataset.keepMember === memberId)?.focus()
  }, [keepMemberId])
  return {
    root,
    /** Call on Cancel, before the confirmation closes. */
    cancelled: (memberId: ParallelWaggleMemberId) => {
      cancelled.current = memberId
    },
  }
}
