const EXECUTABLE_ARGUMENT_OFFSET = 1
/**
 * The V8 flag every Session Host starts with, so it can run a full collection through
 * `globalThis.gc` when it slims down without clients (host-idle-slim.ts). Electron hands
 * `--js-flags` to V8 before the main process's context exists, which is the only time `gc` is
 * installed on it.
 */
export const HOST_EXPOSE_GC_SWITCH = '--js-flags=--expose-gc'
/** The same for a Host that runs as Node (ADR 0084): a Node option before the entry script. */
export const HOST_NODE_EXPOSE_GC_OPTION = '--expose-gc'
const ELECTRON_RUNTIME_PREFIX_SWITCHES = new Set([
  '--no-sandbox',
  '--disable-logging',
  '--log-level=3',
  // Credential store switches QA starts the GUI with, which the GUI forwards to its Host.
  '--use-mock-keychain',
  HOST_EXPOSE_GC_SWITCH,
])
/** Linux Chromium's credential store choice, such as --password-store=basic. */
const PASSWORD_STORE_SWITCH = /^--password-store=[a-z0-9-]+$/
/**
 * A Linux display backend switch a GUI hands to its detached Host, and the value charset this
 * process's parser accepts. `--ozone-platform` and `--ozone-platform-hint` pick the backend (x11,
 * wayland); `--disable-gpu` is the GPU-off workaround for a broken Vulkan stack. The Host is the
 * same Electron runtime on the same display servers, so without the forwarding it dies on the
 * backend the user escaped while the GUI runs fine and the window sits on its startup-timeout
 * screen (#499). The launcher forwards a switch only if it matches, and this parser skips a leading
 * argument only if it matches, so the two halves cannot drift apart.
 */
export const FORWARDED_DISPLAY_SWITCH = /^--(?:ozone-platform(?:-hint)?=[\w-]+|disable-gpu)$/

function isRuntimePrefixSwitch(argument: string) {
  return (
    ELECTRON_RUNTIME_PREFIX_SWITCHES.has(argument) ||
    PASSWORD_STORE_SWITCH.test(argument) ||
    FORWARDED_DISPLAY_SWITCH.test(argument)
  )
}

function afterRuntimePrefix(argv: readonly string[], start: number) {
  let offset = start
  while (isRuntimePrefixSwitch(argv[offset] ?? '')) offset += 1
  return offset
}

export function applicationCliArguments(
  argv: readonly string[],
  options: { readonly isPackaged: boolean },
) {
  // Electron retains these explicit runtime switches in process.argv. Consume only their
  // leading prefix, never scan for a command inside message text or rewrite application options.
  let offset = afterRuntimePrefix(argv, EXECUTABLE_ARGUMENT_OFFSET)
  if (!options.isPackaged) {
    // An unknown switch is not an application path and must not be silently skipped.
    if (argv[offset]?.startsWith('-')) return argv.slice(offset)
    offset += 1
    offset = afterRuntimePrefix(argv, offset)
  }
  // The launcher separates Electron switches from application arguments. Consume only
  // this boundary: a second terminator or later message token belongs to the application.
  if (argv[offset] === '--') offset += 1
  return argv.slice(offset)
}
