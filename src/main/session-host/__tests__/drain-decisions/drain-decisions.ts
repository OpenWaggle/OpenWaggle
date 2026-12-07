/**
 * What a draining Session Host does with each read-only and each settling Host UI channel of one
 * area of machine work (ADR 0079). A read-only channel is `admitted` when its handler neither
 * starts work nor loads Pi resources, `refused` otherwise (then it belongs in
 * `WORKING_HOST_UI_READS` too). A settling channel changes state but starts no work, such as
 * answering or cancelling work already running, so it `settles`: the Host admits it, and the area
 * names why with a comment. The type makes an area decide every channel its
 * `HOST_UI_REVISION_34_<AREA>_READ_ONLY_CHANNELS` and `_SETTLING_CHANNELS` list, and no other.
 */
export type DrainDecisions<
  ReadOnlyChannels extends readonly string[],
  SettlingChannels extends readonly string[],
> = Readonly<
  Record<ReadOnlyChannels[number], 'admitted' | 'refused'> &
    Record<SettlingChannels[number], 'settles'>
>
