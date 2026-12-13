/**
 * The value of Settings > Web search (ADR 0077) and its default. Kept apart from the service
 * catalog in web-search.ts, because the default Settings, which every window loads at start, only
 * need this.
 */

export const WEB_SEARCH_PDF_READERS = ['local', 'datalab', 'gemini'] as const
export type WebSearchPdfReader = (typeof WEB_SEARCH_PDF_READERS)[number]

export const AUTOMATIC_WEB_SEARCH = 'auto'

export interface WebSearchOrderEntry {
  readonly service: string
  /** Off keeps the service listed under Order for Automatic without trying it. */
  readonly on: boolean
}

/** A service the user added: it takes a question at `url` and returns a list of results. */
export interface WebSearchCustomService {
  readonly id: string
  readonly name: string
  readonly url: string
}

export interface WebSearchSettings {
  /** Off: no Session is offered the web tools. */
  readonly enabled: boolean
  /** Automatic, or the one service every search uses. */
  readonly service: string
  /** Order for Automatic, as the user left it; `automaticOrder` adds the services not in it yet. */
  readonly order: readonly WebSearchOrderEntry[]
  readonly customServices: readonly WebSearchCustomService[]
  /** Where a PDF is turned into text. */
  readonly pdf: WebSearchPdfReader
  /** Pages that refuse a visit: a hosted reader may fetch them, and receives their address. */
  readonly hostedReaders: boolean
  /** GitHub links: clone the repository to read its files. */
  readonly githubClone: boolean
  /** YouTube and video: a model answers questions about a video. It needs Gemini. */
  readonly video: boolean
  /** Browser sign-in for Gemini: reads the browser's cookies. */
  readonly browserSignIn: boolean
  /** Summaries: a small model summarizes results first, on the user's credits. */
  readonly summaries: boolean
}

export const DEFAULT_WEB_SEARCH_SETTINGS: WebSearchSettings = {
  enabled: true,
  service: AUTOMATIC_WEB_SEARCH,
  // Two services that need no key, so a search still has one to try when Exa fails or is at its limit.
  order: [
    { service: 'exa', on: true },
    { service: 'duckduckgo', on: true },
  ],
  customServices: [],
  pdf: 'local',
  hostedReaders: false,
  githubClone: true,
  video: true,
  browserSignIn: false,
  summaries: false,
}
