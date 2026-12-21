/**
 * Why a host command does not run here. The standalone build's Node entry starts `host run`
 * before it reaches the command line (`node-entry-invocation.ts`), so it comes here only with
 * options, or in the desktop app's binary.
 */
export function unsupportedHostCommand(command: string, rest: readonly string[]) {
  if (command !== 'run') {
    return `Unsupported OpenWaggle host command: ${command}. Expected status, start, stop or run.`
  }
  if (rest.length > 0) return `openwaggle host run takes no options; got ${rest.join(' ')}.`
  return 'openwaggle host run is for the standalone Session Host for Linux servers; this OpenWaggle starts its Host on demand. Use openwaggle host start to start it now.'
}
