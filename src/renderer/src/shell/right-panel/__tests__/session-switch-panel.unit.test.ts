import { defaultParseSearch, defaultStringifySearch } from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import { navigateKeepingRequestedPanel } from '@/shared/lib/session-switch-panel'
import { extensionRightPanelSurfaceId } from '@/shared/lib/right-panel-surfaces'
import type { SessionRightPanelMemory } from '../right-panel-rail-store'
import { rewriteSessionSwitchPanel } from '../session-switch-panel'

const ORIGIN = 'http://localhost'

function memory(overrides: Partial<SessionRightPanelMemory>) {
  const remembered: SessionRightPanelMemory = {
    surface: null,
    open: false,
    lastFilePath: null,
    terminal: false,
    ...overrides,
  }
  return remembered
}

function rewrite(
  href: string,
  current: string,
  memories: Readonly<Record<string, SessionRightPanelMemory>>,
) {
  const currentUrl = new URL(current, ORIGIN)
  const url = rewriteSessionSwitchPanel(new URL(href, ORIGIN), {
    currentLocation: () => ({
      pathname: currentUrl.pathname,
      search: defaultParseSearch(currentUrl.search),
    }),
    memoryOf: (sessionId) => memories[sessionId],
    parseSearch: defaultParseSearch,
    stringifySearch: (search) => defaultStringifySearch({ ...search }),
  })
  return defaultParseSearch(url.search)
}

describe('rewriteSessionSwitchPanel', () => {
  it('shows the remembered panel of the Session a carried panel switches to', () => {
    expect(
      rewrite('/sessions/beta?panel=diff&qa=1', '/sessions/alpha?panel=diff&qa=1', {
        beta: memory({ open: true, surface: 'session-tree' }),
      }),
    ).toEqual({ panel: 'session-tree', qa: 1 })
  })

  it('opens Changes in the URL a switch commits, with no closed Summary step', () => {
    expect(
      rewrite('/sessions/beta', '/sessions/alpha', {
        beta: memory({ open: true, surface: 'changes' }),
      }),
    ).toEqual({ panel: 'diff' })
  })

  it('closes a carried panel the target Session had closed', () => {
    expect(
      rewrite('/sessions/beta?panel=hive', '/sessions/alpha?panel=hive', {
        beta: memory({ open: false, surface: 'hive' }),
      }),
    ).toEqual({})
  })

  it('reopens the remembered file', () => {
    expect(
      rewrite('/sessions/beta', '/sessions/alpha', {
        beta: memory({ open: true, surface: 'files', lastFilePath: 'src/a.ts' }),
      }),
    ).toEqual({ panel: 'file', filePath: 'src/a.ts' })
  })

  // #547: a remembered extension panel came back from a 0 ms timer, after one closed frame.
  it('opens a remembered extension panel in the switch, by its ids alone', () => {
    const surface = extensionRightPanelSurfaceId({ extensionId: 'linear', sidePanelId: 'issues' })
    expect(
      rewrite(
        '/sessions/beta?panel=extension-side-panel&sidePanelExtensionId=other&sidePanelId=x&sidePanelPackagePath=%2Fpkg&sidePanelContentHash=h',
        '/sessions/alpha?panel=extension-side-panel&sidePanelExtensionId=other&sidePanelId=x&sidePanelPackagePath=%2Fpkg&sidePanelContentHash=h',
        { beta: memory({ open: true, surface }) },
      ),
    ).toEqual({
      panel: 'extension-side-panel',
      sidePanelExtensionId: 'linear',
      sidePanelId: 'issues',
    })
  })

  it('keeps the carried panel for a Session with no memory', () => {
    expect(rewrite('/sessions/beta?panel=hive', '/sessions/alpha?panel=hive', {})).toEqual({
      panel: 'hive',
    })
  })

  it('keeps a panel the navigation chose for itself', () => {
    expect(
      rewrite('/sessions/beta?panel=diff', '/sessions/alpha', {
        beta: memory({ open: true, surface: 'session-tree' }),
      }),
    ).toEqual({ panel: 'diff' })
  })

  it('keeps the Hive panel open while moving across the Hive', () => {
    let search: object = {}
    navigateKeepingRequestedPanel(() => {
      search = rewrite('/sessions/beta?panel=hive', '/sessions/alpha?panel=hive', {
        beta: memory({ open: true, surface: 'changes' }),
      })
    })
    expect(search).toEqual({ panel: 'hive' })
  })

  it('leaves navigations within one Session alone', () => {
    expect(
      rewrite('/sessions/alpha?panel=diff', '/sessions/alpha?panel=diff', {
        alpha: memory({ open: true, surface: 'session-tree' }),
      }),
    ).toEqual({ panel: 'diff' })
  })
})
