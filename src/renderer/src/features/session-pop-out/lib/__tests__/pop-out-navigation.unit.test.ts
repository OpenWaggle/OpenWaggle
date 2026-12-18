import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import { popOutNavigationDecision } from '../pop-out-navigation'

const OWN = SessionId('own session')
const OWN_PATH = '/sessions/own%20session'

function location(pathname: string, search: Record<string, string | number | undefined> = {}) {
  const query = new URLSearchParams(
    Object.entries(search).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, String(value)]],
    ),
  ).toString()
  const searchStr = query === '' ? '' : `?${query}`
  return { pathname, search, searchStr, href: `${pathname}${searchStr}` }
}

describe('popOutNavigationDecision', () => {
  it.each([
    ['its own Session', location(OWN_PATH)],
    ['its own Session at a branch and node', location(OWN_PATH, { branch: 'b', node: 'n' })],
    ['a panel the router cleared', location(OWN_PATH, { branch: 'b', panel: undefined })],
  ])('stays on %s', (_name, target) => {
    expect(popOutNavigationDecision(target, OWN)).toEqual({ kind: 'stay' })
  })

  // Decision 7: what the pop-out cannot show returns its Session with that thing open.
  it.each([
    ['the diff', location(OWN_PATH, { panel: 'diff' })],
    ['a file', location(OWN_PATH, { panel: 'file', filePath: 'src/a.ts', fileLine: 3 })],
    ['resources', location(OWN_PATH, { panel: 'resources', resourceId: 'r' })],
    ['the legacy diff flag', location(OWN_PATH, { diff: 1 })],
  ])('returns its Session with %s open', (_name, target) => {
    expect(popOutNavigationDecision(target, OWN)).toEqual({
      kind: 'return',
      search: target.searchStr,
    })
  })

  // Another Session opens in the main window as a request for that Session and its query.
  it.each([
    ['another Session', location('/sessions/other'), ''],
    ['another Session with a panel', location('/sessions/other', { panel: 'hive' }), '?panel=hive'],
    ['another Session with spaces', location('/sessions/an%20other'), ''],
  ])('asks the main window to open %s', (_name, target, search) => {
    expect(popOutNavigationDecision(target, OWN)).toEqual({
      kind: 'main-window',
      request: {
        kind: 'open-session',
        sessionId: SessionId(decodeURIComponent(target.pathname.slice('/sessions/'.length))),
        search,
      },
    })
  })

  // Settings, a Sidebar page, the home screen or anything else opens in the main window as a
  // location.
  it.each([
    ['Settings', location('/settings/general')],
    ['a Sidebar page', location('/pages/memory')],
    ['the home screen', location('/')],
    ['a path below its own Session', location(`${OWN_PATH}/tree`)],
  ])('sends %s to the main window', (_name, target) => {
    expect(popOutNavigationDecision(target, OWN)).toEqual({
      kind: 'main-window',
      request: { kind: 'location', href: target.href },
    })
  })
})
