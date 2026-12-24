import { LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS } from '@shared/schemas/linked-change-request'
import { SessionId } from '@shared/types/brand'
import { describe, expect, it, vi } from 'vitest'
import { linkedChangeRequestSummariesQueryOptions } from '../linked-change-requests'

vi.mock('@/shared/lib/ipc', () => ({ api: {} }))

/** The ids the read names, as its key carries them. */
function keyIds(ids: readonly SessionId[]) {
  return linkedChangeRequestSummariesQueryOptions(ids).queryKey[2]
}

describe('the sidebar summaries read', () => {
  it('names the first Sessions in the sidebar’s order when it lists more than it can read', () => {
    // Listed first, sorted last: a sort before the cut would leave the top row out.
    const listed = [
      SessionId('zz-top-row'),
      ...Array.from({ length: LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS }, (_, index) =>
        SessionId(`session-${String(index).padStart(4, '0')}`),
      ),
    ]

    const ids = keyIds(listed) ?? []

    expect(ids).toHaveLength(LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS)
    expect(ids).toContain('zz-top-row')
    expect(ids).not.toContain(listed.at(-1))
    expect(ids).toEqual([...ids].sort())
  })

  it('names each Session once, and the same order of Sessions reads the same key', () => {
    const listed = [SessionId('b'), SessionId('a'), SessionId('b')]

    expect(keyIds(listed)).toEqual(['a', 'b'])
    expect(keyIds([SessionId('a'), SessionId('b')])).toEqual(keyIds(listed))
  })

  it('builds the key once for a list the caller passes again', () => {
    const listed = [SessionId('b'), SessionId('a')]

    expect(keyIds(listed)).toBe(keyIds(listed))
  })
})
