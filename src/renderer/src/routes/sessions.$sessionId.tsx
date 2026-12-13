import { createFileRoute, retainSearchParams } from '@tanstack/react-router'
import { ROUTE_PANEL_SEARCH_KEYS } from '@/shared/lib/session-switch-panel'
import { ChatSessionRouteView } from './-chat-route-views'
import { type ChatRouteSearch, parseChatRouteSearch } from './-route-search'

/** A navigation within a Session keeps its panel; one to another Session shows that Session's. */
const RETAINED_CHAT_SEARCH_PARAMS = [
  ...ROUTE_PANEL_SEARCH_KEYS,
] satisfies readonly (keyof ChatRouteSearch)[]

export const Route = createFileRoute('/sessions/$sessionId')({
  validateSearch: (search) => parseChatRouteSearch(search),
  search: {
    middlewares: [retainSearchParams<ChatRouteSearch>(RETAINED_CHAT_SEARCH_PARAMS)],
  },
  component: ChatSessionRouteView,
})
