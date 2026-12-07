/**
 * What a draining Session Host does with each read-only Host UI channel of one area of machine
 * work (ADR 0079): `admitted` when its handler neither starts work nor loads Pi resources,
 * `refused` otherwise (then it belongs in `WORKING_HOST_UI_READS` too). The type makes an area
 * decide every channel its `HOST_UI_REVISION_34_<AREA>_READ_ONLY_CHANNELS` lists, and no other.
 */
export type DrainDecisions<Channels extends readonly string[]> = Readonly<
  Record<Channels[number], 'admitted' | 'refused'>
>
