import {
  isBuiltInRightPanelSurfaceId,
  parseExtensionRightPanelSurfaceId,
} from '@/shared/lib/right-panel-surfaces'
import {
  navigationKeepsRequestedPanel,
  ROUTE_PANEL_SEARCH_KEYS,
} from '@/shared/lib/session-switch-panel'
import { EXTENSION_SIDE_PANEL_ROUTE_PANEL } from '../ui-store'
import type { SessionRightPanelMemory } from './right-panel-rail-store'
import { chatRouteSessionId } from '@/shared/lib/route-panel-request'

type PanelSearchEntries = ReadonlyMap<string, unknown>

function samePanelSearch(left: PanelSearchEntries, right: PanelSearchEntries) {
  return ROUTE_PANEL_SEARCH_KEYS.every((key) => left.get(key) === right.get(key))
}

const CLOSED_PANEL: PanelSearchEntries = new Map()

/**
 * The route search fields that show what a Session's panel showed last, or null to keep the carried
 * ones (the same extension panel, already with its package). A remembered extension panel opens by
 * its extension and side panel ids alone, which are its identity (#547): the panel shows its own
 * loading state until the registry answers, and its own unavailable state if the extension is
 * gone. A remembered workspace surface or side Terminal shows no route panel: the workspace panel
 * restores itself per owner.
 */
export function rememberedRouteSearch(
  memory: SessionRightPanelMemory,
  carried: PanelSearchEntries,
) {
  const surface = memory.surface
  if (!memory.open || memory.terminal || surface === null) return CLOSED_PANEL
  if (surface === 'changes') return new Map([['panel', 'diff']])
  if (surface === 'session-tree' || surface === 'hive' || surface === 'resources') {
    return new Map([['panel', surface]])
  }
  if (surface === 'files') {
    return memory.lastFilePath === null
      ? new Map([['panel', 'file']])
      : new Map([
          ['panel', 'file'],
          ['filePath', memory.lastFilePath],
        ])
  }
  if (isBuiltInRightPanelSurfaceId(surface)) return CLOSED_PANEL
  const extension = parseExtensionRightPanelSurfaceId(surface)
  if (extension === null) return CLOSED_PANEL
  const carriesSameExtension =
    carried.get('panel') === EXTENSION_SIDE_PANEL_ROUTE_PANEL &&
    carried.get('sidePanelExtensionId') === extension.extensionId &&
    carried.get('sidePanelId') === extension.sidePanelId
  if (carriesSameExtension) return null
  return new Map([
    ['panel', EXTENSION_SIDE_PANEL_ROUTE_PANEL],
    ['sidePanelExtensionId', extension.extensionId],
    ['sidePanelId', extension.sidePanelId],
  ])
}

interface SessionSwitchPanelRewriteInput {
  /** The router's current location, read when a navigation is built. */
  readonly currentLocation: () => { readonly pathname: string; readonly search: object }
  readonly memoryOf: (sessionId: string) => SessionRightPanelMemory | undefined
  readonly parseSearch: (search: string) => object
  readonly stringifySearch: (search: object) => string
}

const PANEL_KEYS: ReadonlySet<string> = new Set(ROUTE_PANEL_SEARCH_KEYS)

/**
 * Each Session keeps its own panel (ADR 0043): a navigation to another Session that does not choose
 * a panel itself shows the panel the target Session remembers. The Session route retains the panel
 * search across navigations, so without this the previous Session's panel replaced the target's,
 * and a remembered panel only came back from a timer after the switch had painted it closed.
 *
 * Applied as the router's output rewrite, so the remembered panel is in the URL the navigation
 * commits: every reader of the route sees it in the same render as the switch. A target with no
 * memory keeps the panel carried over. Navigations that type a URL (popstate) are left as written.
 */
export function rewriteSessionSwitchPanel(url: URL, input: SessionSwitchPanelRewriteInput) {
  const target = chatRouteSessionId(url.pathname)
  if (target === null || navigationKeepsRequestedPanel()) return url
  const current = input.currentLocation()
  if (chatRouteSessionId(current.pathname) === target) return url
  const search = new Map<string, unknown>(Object.entries(input.parseSearch(url.search)))
  // A navigation that names a panel of its own keeps it; only a carried-over panel defers to memory.
  if (!samePanelSearch(search, new Map(Object.entries(current.search)))) return url
  const memory = input.memoryOf(target)
  if (memory === undefined) return url
  const remembered = rememberedRouteSearch(memory, search)
  if (remembered === null) return url
  const kept = [...search].filter(([key]) => !PANEL_KEYS.has(key))
  url.search = input.stringifySearch(Object.fromEntries([...kept, ...remembered]))
  return url
}
