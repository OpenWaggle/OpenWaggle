/** Whether the Session's grant permits a hive action. */
type Permits = (action: string) => boolean

/**
 * search works as history (#622 decision 1, amended after stage 0): archived Sessions and, when
 * the grant can read them, full transcripts are in by default. fullTranscript also needs
 * sessions:read, so a discover-only grant is not told about transcripts.
 */
export function searchGuideline(readsTranscripts: boolean) {
  return [
    'search matches words, and a Session matches only when it has every word, so search a few distinctive ones.',
    `It includes archived Sessions, marked archived: true, unless includeArchived is false${readsTranscripts ? ', and searches full transcripts unless fullTranscript is false, which searches only titles, tasks and previews' : ''}.`,
    readsTranscripts
      ? 'A transcript match carries a snippet of its best matching message, the most recent of equals, and transcriptMatch (nodeId, runId, createdOrder); read around it with items and afterCreatedOrder.'
      : '',
    "When nothing matches, try other or fewer words, or catalogScope all. A later page's cursor needs the same options.",
  ]
    .filter(Boolean)
    .join(' ')
}

/** The search options in the always-visible rules, so history search needs no help call. */
export function searchEssential(permits: Permits) {
  if (!permits('search')) return undefined
  return permits('read')
    ? 'search finds past Sessions by words, archived ones and full transcripts included (every Chat from a Chat, else your project; catalogScope all for both). Each match has a snippet and transcriptMatch of its best message.'
    : 'search finds past Sessions by words, archived ones included (every Chat from a Chat, else your project; catalogScope all for both).'
}
