/**
 * The section preferences of ADR 0093, read back through the same storage a relaunch reads.
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SIDEBAR_PAGE_IDS } from '@/shared/lib/sidebar-pages'
import { SIDEBAR_ROW_PX } from '../../constants/sidebar-layout'
import { DEFAULT_CHATS_HEIGHT_PX, DEFAULT_DETAILED_ROWS } from '../sidebar-view-fields'
import { useSidebarViewStore } from '../sidebar-view-store'

const STORAGE_KEY = 'openwaggle:sidebar-view:v1'
/** Longer than the store's write delay, so a drain always completes. */
const WRITE_DRAIN_MS = 600

function resetSections() {
  useSidebarViewStore.setState({
    sectionOrder: 'projects-first',
    chatsHeightPx: DEFAULT_CHATS_HEIGHT_PX,
    pageOrder: SIDEBAR_PAGE_IDS,
    pagesFolded: false,
    projectsFolded: false,
    chatsFolded: false,
    detailedRows: DEFAULT_DETAILED_ROWS,
  })
}

/** Store `state` as a previous launch would have left it, then read it back. */
async function relaunchWith(state: object) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ state, version: 1 }))
  await useSidebarViewStore.persist.rehydrate()
  return useSidebarViewStore.getState()
}

describe('sidebar view store: section preferences', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    resetSections()
    await vi.advanceTimersByTimeAsync(WRITE_DRAIN_MS)
    window.localStorage.clear()
  })

  afterEach(async () => {
    await vi.runOnlyPendingTimersAsync()
    vi.useRealTimers()
  })

  it('starts with Projects first, five rows of Chats, the default pages, nothing folded, and one-line rows', async () => {
    const state = await relaunchWith({})

    expect(state.sectionOrder).toBe('projects-first')
    expect(state.chatsHeightPx).toBe(DEFAULT_CHATS_HEIGHT_PX)
    expect(state.pageOrder).toEqual(SIDEBAR_PAGE_IDS)
    expect(state.pagesFolded).toBe(false)
    expect(state.projectsFolded).toBe(false)
    expect(state.chatsFolded).toBe(false)
    expect(state.detailedRows).toEqual({ pinned: false, projects: false, chats: false })
    // Five one-line Chat rows, each 32px with the gap under it.
    expect(DEFAULT_CHATS_HEIGHT_PX).toBe(5 * SIDEBAR_ROW_PX.chatOneLine)
  })

  it('restores every section preference after a relaunch', async () => {
    const store = useSidebarViewStore.getState()
    store.setSectionOrder('chats-first')
    store.setChatsHeightPx(320)
    store.setPageOrder(['mcp', ...SIDEBAR_PAGE_IDS.filter((id) => id !== 'mcp')])
    store.setPagesFolded(true)
    store.setProjectsFolded(true)
    store.setChatsFolded(true)
    store.toggleDetailedRows('chats')
    await vi.advanceTimersByTimeAsync(WRITE_DRAIN_MS)
    const onDisk = window.localStorage.getItem(STORAGE_KEY)

    resetSections()
    await vi.advanceTimersByTimeAsync(WRITE_DRAIN_MS)
    window.localStorage.setItem(STORAGE_KEY, onDisk ?? '')
    await useSidebarViewStore.persist.rehydrate()

    const state = useSidebarViewStore.getState()
    expect(state.sectionOrder).toBe('chats-first')
    expect(state.chatsHeightPx).toBe(320)
    expect(state.pageOrder[0]).toBe('mcp')
    expect(state.pagesFolded).toBe(true)
    expect(state.projectsFolded).toBe(true)
    expect(state.chatsFolded).toBe(true)
    expect(state.detailedRows).toEqual({ pinned: false, projects: false, chats: true })
  })

  it('falls back field by field when the payload is malformed', async () => {
    const state = await relaunchWith({
      sectionOrder: 'sideways',
      chatsHeightPx: 'tall',
      pageOrder: 'scheduled',
      pagesFolded: 'yes',
      projectsFolded: 1,
      chatsFolded: null,
      detailedRows: { pinned: true, projects: 'no' },
    })

    expect(state.sectionOrder).toBe('projects-first')
    expect(state.chatsHeightPx).toBe(DEFAULT_CHATS_HEIGHT_PX)
    expect(state.pageOrder).toEqual(SIDEBAR_PAGE_IDS)
    expect(state.pagesFolded).toBe(false)
    expect(state.projectsFolded).toBe(false)
    expect(state.chatsFolded).toBe(false)
    expect(state.detailedRows).toEqual({ pinned: true, projects: false, chats: false })
  })

  it('drops unknown and repeated pages from a saved order and appends the missing ones', async () => {
    const state = await relaunchWith({ pageOrder: ['skills', 'nonsense', 'memory', 'skills', 7] })

    expect(state.pageOrder).toEqual([
      'skills',
      'memory',
      ...SIDEBAR_PAGE_IDS.filter((id) => id !== 'skills' && id !== 'memory'),
    ])
  })

  it('keeps a stored Chats height within bounds', async () => {
    expect((await relaunchWith({ chatsHeightPx: -40 })).chatsHeightPx).toBe(0)
    expect((await relaunchWith({ chatsHeightPx: 1e9 })).chatsHeightPx).toBe(4000)
  })

  it('cannot be given a page order that drops or repeats a page', () => {
    useSidebarViewStore.getState().setPageOrder(['usage', 'usage'])

    const { pageOrder } = useSidebarViewStore.getState()
    expect(pageOrder[0]).toBe('usage')
    expect([...pageOrder].sort()).toEqual([...SIDEBAR_PAGE_IDS].sort())
  })

  it('keeps state identity for a setter that changes nothing', () => {
    const before = useSidebarViewStore.getState()
    before.setSectionOrder('projects-first')
    before.setChatsHeightPx(DEFAULT_CHATS_HEIGHT_PX)
    before.setPageOrder([...SIDEBAR_PAGE_IDS])
    before.setPagesFolded(false)
    before.setProjectsFolded(false)
    before.setChatsFolded(false)

    expect(useSidebarViewStore.getState()).toBe(before)
  })

  it('toggles Detailed rows for one section only', () => {
    useSidebarViewStore.getState().toggleDetailedRows('projects')
    expect(useSidebarViewStore.getState().detailedRows).toEqual({
      pinned: false,
      projects: true,
      chats: false,
    })
    useSidebarViewStore.getState().toggleDetailedRows('projects')
    expect(useSidebarViewStore.getState().detailedRows.projects).toBe(false)
  })
})
