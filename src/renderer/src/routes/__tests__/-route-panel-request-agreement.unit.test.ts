import { describe, expect, it } from 'vitest'
import { routePanelRequestFromSearch } from '@/shared/lib/route-panel-request'
import { chatRoutePanelRequestKey } from '../-right-sidebar-coordination'
import { chatRightSidebarFromSearch, resolveChatRightSidebarPanel } from '../-right-sidebar-panel'
import { parseChatRouteSearch } from '../-route-search'

const EXTENSION = {
  panel: 'extension-side-panel',
  sidePanelExtensionId: 'linear',
  sidePanelId: 'issues',
}

/**
 * RightSidebarClaimProvider derives the route panel request from the router's search, and the chat
 * route surface from the sidebar state its route view reads from the same search (#547). If they
 * disagree, the derived claim and the route's own claim name different panels and the right side
 * closes for a commit.
 */
describe('route panel request agreement', () => {
  it.each([
    { name: 'no panel', search: {}, sessionId: 'session-1' },
    { name: 'Changes', search: { panel: 'diff' }, sessionId: 'session-1' },
    { name: 'legacy diff flag', search: { diff: '1' }, sessionId: 'session-1' },
    { name: 'Session Tree', search: { panel: 'session-tree' }, sessionId: 'session-1' },
    { name: 'Hive', search: { panel: 'hive' }, sessionId: 'session-1' },
    { name: 'Hive on the new-Session route', search: { panel: 'hive' }, sessionId: null },
    { name: 'resources', search: { panel: 'resources', resourceView: 'outputs' }, sessionId: 's' },
    { name: 'file navigator', search: { panel: 'file' }, sessionId: 'session-1' },
    {
      name: 'file at a line',
      search: { panel: 'file', filePath: 'src/a.ts', fileLine: '12' },
      sessionId: 'session-1',
    },
    {
      name: 'own change request',
      search: {
        panel: 'change-request',
        changeRequestUrl: 'https://example.test/pr/1',
        changeRequestSessionId: 'session-1',
      },
      sessionId: 'session-1',
    },
    {
      name: "another Session's change request",
      search: {
        panel: 'change-request',
        changeRequestUrl: 'https://example.test/pr/1',
        changeRequestSessionId: 'session-2',
      },
      sessionId: 'session-1',
    },
    { name: 'extension panel by its ids', search: EXTENSION, sessionId: 'session-1' },
    {
      name: 'extension panel with its package',
      search: { ...EXTENSION, sidePanelPackagePath: '/pkg', sidePanelContentHash: 'hash' },
      sessionId: 'session-1',
    },
    { name: 'extension panel without its ids', search: { panel: 'extension-side-panel' } },
  ])('$name', ({ search, sessionId = 'session-1' }) => {
    const parsed = parseChatRouteSearch(search)
    const surfaceKey = chatRoutePanelRequestKey(
      chatRightSidebarFromSearch(parsed, sessionId),
      resolveChatRightSidebarPanel(chatRightSidebarFromSearch(parsed, sessionId), 'diff'),
    )

    expect(surfaceKey).toBe(routePanelRequestFromSearch(parsed, sessionId))
  })
})
