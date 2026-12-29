/**
 * The section preferences of ADR 0093, read back through the same storage a relaunch reads.
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SIDEBAR_PAGE_IDS } from '@/shared/lib/sidebar-pages'
import { SIDEBAR_ROW_PX } from '../../constants/sidebar-layout'
import {
  SIDEBAR_DEFAULT_WIDTH_PX,
  SIDEBAR_MIN_WIDTH_PX,
  SIDEBAR_STORED_MAX_WIDTH_PX,
} from '../../lib/sidebar-width'
import {
  DEFAULT_CHATS_HEIGHT_PX,
  DEFAULT_ROW_DENSITY,
  DEFAULT_ROW_DISPLAY_PREFS,
  detailedRowsFromDensity,
} from '../sidebar-view-fields'
import { useSidebarViewStore } from '../sidebar-view-store'

const STORAGE_KEY = 'openwaggle:sidebar-view:v1'
/** Longer than the store's write delay, so a drain always completes. */
const WRITE_DRAIN_MS = 600

function resetSections() {
  useSidebarViewStore.setState({
    sectionOrder: 'projects-first',
    chatsHeightPx: DEFAULT_CHATS_HEIGHT_PX,
    sidebarWidthPx: SIDEBAR_DEFAULT_WIDTH_PX,
    pageOrder: SIDEBAR_PAGE_IDS,
    pagesFolded: false,
    projectsFolded: false,
    chatsFolded: false,
    rowDensity: DEFAULT_ROW_DENSITY,
    detailedRows: detailedRowsFromDensity(DEFAULT_ROW_DENSITY),
    rowDisplayPrefs: DEFAULT_ROW_DISPLAY_PREFS,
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

  it('starts with Projects first, 3-Zone cards in Projects, Compact in Pinned and Chats, and default display prefs', async () => {
    const state = await relaunchWith({})

    expect(state.sectionOrder).toBe('projects-first')
    expect(state.chatsHeightPx).toBe(DEFAULT_CHATS_HEIGHT_PX)
    expect(state.pageOrder).toEqual(SIDEBAR_PAGE_IDS)
    expect(state.pagesFolded).toBe(false)
    expect(state.projectsFolded).toBe(false)
    expect(state.chatsFolded).toBe(false)
    expect(state.rowDensity).toEqual({ pinned: 'compact', projects: 'card', chats: 'compact' })
    expect(state.detailedRows).toEqual({ pinned: true, projects: true, chats: true })
    expect(state.rowDisplayPrefs).toEqual(DEFAULT_ROW_DISPLAY_PREFS)
    expect(DEFAULT_CHATS_HEIGHT_PX).toBe(5 * SIDEBAR_ROW_PX.chatOneLine)
  })

  it('migrates legacy detailedRows losslessly when rowDensity is absent', async () => {
    const state = await relaunchWith({
      detailedRows: { pinned: true, projects: false, chats: false },
    })

    expect(state.rowDensity).toEqual({ pinned: 'card', projects: 'oneline', chats: 'oneline' })
    expect(state.detailedRows).toEqual({ pinned: true, projects: false, chats: false })
  })

  it('restores every section preference, density, and display pref after a relaunch', async () => {
    const store = useSidebarViewStore.getState()
    store.setSectionOrder('chats-first')
    store.setChatsHeightPx(320)
    store.setPageOrder(['mcp', ...SIDEBAR_PAGE_IDS.filter((id) => id !== 'mcp')])
    store.setPagesFolded(true)
    store.setProjectsFolded(true)
    store.setChatsFolded(true)
    store.setRowDensity('chats', 'oneline')
    store.setRowDensity('projects', 'compact')
    store.setRowDisplayPref('autoArchiveMerged', true)
    store.setRowDisplayPref('autoFoldQuietIdle', false)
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
    expect(state.rowDensity).toEqual({ pinned: 'compact', projects: 'compact', chats: 'oneline' })
    expect(state.detailedRows).toEqual({ pinned: true, projects: true, chats: false })
    expect(state.rowDisplayPrefs.autoArchiveMerged).toBe(true)
    expect(state.rowDisplayPrefs.autoFoldQuietIdle).toBe(false)
  })

  it('falls back field by field when the payload is malformed', async () => {
    const state = await relaunchWith({
      sectionOrder: 'sideways',
      chatsHeightPx: 'tall',
      pageOrder: 'scheduled',
      pagesFolded: 'yes',
      projectsFolded: 1,
      chatsFolded: null,
      rowDensity: { pinned: 'card', projects: 'huge' },
      rowDisplayPrefs: { autoFoldQuietIdle: 'nope', showBranch: false },
    })

    expect(state.sectionOrder).toBe('projects-first')
    expect(state.chatsHeightPx).toBe(DEFAULT_CHATS_HEIGHT_PX)
    expect(state.pageOrder).toEqual(SIDEBAR_PAGE_IDS)
    expect(state.pagesFolded).toBe(false)
    expect(state.projectsFolded).toBe(false)
    expect(state.chatsFolded).toBe(false)
    expect(state.rowDensity).toEqual({ pinned: 'card', projects: 'card', chats: 'compact' })
    expect(state.rowDisplayPrefs.autoFoldQuietIdle).toBe(true)
    expect(state.rowDisplayPrefs.showBranch).toBe(false)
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

  it('persists, resets, and sanitizes sidebarWidthPx across relaunches', async () => {
    useSidebarViewStore.getState().setSidebarWidthPx(460)
    await vi.advanceTimersByTimeAsync(WRITE_DRAIN_MS)
    const onDisk = window.localStorage.getItem(STORAGE_KEY)

    useSidebarViewStore.getState().resetSidebarWidthPx()
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBe(SIDEBAR_DEFAULT_WIDTH_PX)
    await vi.advanceTimersByTimeAsync(WRITE_DRAIN_MS)

    window.localStorage.setItem(STORAGE_KEY, onDisk ?? '')
    await useSidebarViewStore.persist.rehydrate()
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBe(460)

    expect((await relaunchWith({ sidebarWidthPx: 40 })).sidebarWidthPx).toBe(SIDEBAR_MIN_WIDTH_PX)
    expect((await relaunchWith({ sidebarWidthPx: 99_999 })).sidebarWidthPx).toBe(
      SIDEBAR_STORED_MAX_WIDTH_PX,
    )
    expect((await relaunchWith({ sidebarWidthPx: 'corrupt' })).sidebarWidthPx).toBe(
      SIDEBAR_DEFAULT_WIDTH_PX,
    )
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
    before.setRowDensity('projects', 'card')
    before.setRowDisplayPref('showBranch', true)

    expect(useSidebarViewStore.getState()).toBe(before)
  })

  it('updates row density per section or across all sections', () => {
    useSidebarViewStore.getState().setRowDensity('projects', 'oneline')
    expect(useSidebarViewStore.getState().rowDensity).toEqual({
      pinned: 'compact',
      projects: 'oneline',
      chats: 'compact',
    })
    useSidebarViewStore.getState().setAllRowDensities('oneline')
    expect(useSidebarViewStore.getState().rowDensity).toEqual({
      pinned: 'oneline',
      projects: 'oneline',
      chats: 'oneline',
    })
    useSidebarViewStore.getState().toggleDetailedRows('projects')
    expect(useSidebarViewStore.getState().rowDensity.projects).toBe('card')
    expect(useSidebarViewStore.getState().detailedRows.projects).toBe(true)
  })
})
