import { defineMemoryProvider, type MemoryProviderReadNote } from '@openwaggle/extension-sdk'

export const HANDBOOK_PROVIDER_ID = 'handbook'

const HANDBOOK_URL = 'https://openwaggle.ai/docs'
/** The team keeps this part of the handbook in Obsidian; the manifest declares `obsidian`. */
const HANDBOOK_VAULT_URL = 'obsidian://open?vault=Handbook&file='
const DEFAULT_SEARCH_LIMIT = 10
const COMBINING_MARKS = /\p{M}/gu

/**
 * A team handbook the extension ships: read-only notes with a folder and a link to the source, an
 * `https:` page or, for the Team note, an `obsidian:` link that asks the person once (Q53). Each
 * carries the time it was written and last changed; without them a note reads as changed in 1970.
 */
export const HANDBOOK_NOTES: readonly MemoryProviderReadNote[] = [
  {
    id: 'onboarding/first-build.md',
    text: 'Run bun install before the first dev build of the handbook project.',
    details: 'The install also prepares the native modules the app loads.',
    folder: 'Onboarding',
    openUrl: `${HANDBOOK_URL}/getting-started`,
    createdAt: Date.UTC(2026, 8, 14, 9, 30),
    updatedAt: Date.UTC(2026, 10, 2, 16, 5),
  },
  {
    id: 'style/commit-subjects.md',
    text: 'Commit subjects in the handbook project follow Conventional Commits.',
    folder: 'Style',
    openUrl: `${HANDBOOK_URL}/developer-workflow`,
    createdAt: Date.UTC(2026, 8, 21, 11, 0),
    updatedAt: Date.UTC(2026, 8, 21, 11, 0),
  },
  {
    id: 'team/friday-demo.md',
    text: 'The Friday café demo shows what the handbook team shipped that week.',
    details: 'Bring one screenshot; the demo lasts fifteen minutes.',
    folder: 'Team',
    openUrl: `${HANDBOOK_VAULT_URL}Team%2FFriday%20demo`,
    createdAt: Date.UTC(2026, 9, 9, 14, 45),
    updatedAt: Date.UTC(2026, 11, 4, 10, 15),
  },
]

function normalized(text: string) {
  return text.normalize('NFKD').replace(COMBINING_MARKS, '').toLowerCase()
}

/** How many words of the query a note holds, in its text, details or folder. */
function matchedWords(note: MemoryProviderReadNote, words: readonly string[]) {
  const haystack = normalized([note.text, note.details ?? '', note.folder ?? ''].join('\n'))
  return words.filter((word) => haystack.includes(word)).length
}

/**
 * The read-only `handbook` provider. It has no `setLoad`, so a pin the person sets on a handbook
 * note is kept by OpenWaggle (the host-pin fallback), and no `getStatus`, so it counts as ready.
 */
export function createHandbookProvider() {
  return defineMemoryProvider({
    id: HANDBOOK_PROVIDER_ID,
    name: 'Handbook',
    description: 'A read-only team handbook the extension ships with.',
    storageKind: 'local',
    scopes: ['personal'],
    readOnly: true,
    async list(request) {
      if (request.scope.kind !== 'personal') return { notes: [] }
      // Every handbook note loads on demand; OpenWaggle adds the person's pins itself.
      return { notes: request.load === 'always' ? [] : HANDBOOK_NOTES }
    },
    async search(request) {
      if (request.scope.kind !== 'personal') return { results: [] }
      const words = normalized(request.query)
        .split(/\s+/u)
        .filter((word) => word.length > 0)
      const results = HANDBOOK_NOTES.map((note) => ({ note, score: matchedWords(note, words) }))
        .filter((result) => result.score > 0)
        .sort((left, right) => right.score - left.score)
        .slice(0, request.limit ?? DEFAULT_SEARCH_LIMIT)
      return { results }
    },
  })
}
