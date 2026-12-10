import { invalidHostUiInput } from './host-ui-operation-validation'

/** A guard for the channels one area lists; an area that lists none yet matches nothing. */
export function areaChannelGuard<const Channels extends readonly string[]>(channels: Channels) {
  const names: ReadonlySet<string> = new Set<string>(channels)
  return (channel: string): channel is Channels[number] => names.has(channel)
}

/**
 * The answer for a channel no area operation routes. Its argument is `never`, so a channel added
 * to an area's list fails to compile until the area's dispatcher routes it.
 */
export function unroutedAreaChannel(channel: never) {
  return invalidHostUiInput(`No Session Host operation answers "${String(channel)}".`)
}
