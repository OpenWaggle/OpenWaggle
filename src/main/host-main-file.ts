/**
 * The file the main build emits from `src/main/host-main.ts` beside the main bundle: the Session
 * Host's Node entry, which the desktop app starts with Electron as Node and a standalone Host runs
 * on Node (ADR 0090, scripts/vite/main-host-entry.ts). Kept free of runtime imports: the boot shim
 * reads it.
 */
export const HOST_MAIN_FILE_NAME = 'host-main.js'

/**
 * The Session Host's boot entry beside it (`src/main/boot/host-boot.ts`): every Host launch runs it. It
 * turns on V8's compile cache, then loads `host-main.js`.
 */
export const HOST_BOOT_FILE_NAME = 'host-boot.js'

/**
 * The `$0` of an AppImage's Host launcher shell (`scripts/appimage-session-host.sh`): names it in a
 * process list, apart from the Host it runs. `scripts/bench/session-host-command-line.ts` spells it
 * out (main's copy measures pull requests); `session-host-command-line-launch.unit.test.ts`
 * holds it to the launches made here.
 */
export const APPIMAGE_SESSION_HOST_LAUNCHER_NAME = 'openwaggle-appimage-session-host'

/**
 * The standalone build's `openwaggle` command on Node (ADR 0095): `src/main/boot/cli-boot.ts`,
 * which the install's `bin/openwaggle` runs. It turns on V8's compile cache, then loads
 * `cli-main.js`, or `host-main.js` for `openwaggle host run`.
 */
export const CLI_BOOT_FILE_NAME = 'cli-boot.js'

/** The bundle of the standalone build's commands, from `src/main/cli-main.ts`. */
export const CLI_MAIN_FILE_NAME = 'cli-main.js'

/**
 * The switch of a Host a service manager runs in the foreground (`openwaggle host run`, ADR 0095),
 * which keeps running while idle until it is stopped: `cli-boot.js` adds it, and the Host reads it
 * (`session-host-bootstrap.ts`).
 */
export const SESSION_HOST_SERVICE_SWITCH = 'openwaggle-host-service'

/**
 * What a service Host (`openwaggle host run`) exits with when another Host owns the profile, such
 * as one a command started on demand: sysexits' EX_TEMPFAIL, a failure, so systemd's
 * `Restart=on-failure` tries again once that Host has exited (ADR 0095). A Host started on demand
 * exits with 0 then, since the client that launched it uses the other one.
 */
export const SERVICE_HOST_PROFILE_OWNED_EXIT_CODE = 75

/**
 * Exit status a service Host (`openwaggle host run`) uses after a self-recovery or upgrade drain
 * (ADR 0095), so systemd's `Restart=on-failure` starts the fresh Host automatically while explicit
 * `openwaggle host stop` and `systemctl --user stop` still exit 0 and stay stopped.
 */
export const SERVICE_HOST_DRAIN_RESTART_EXIT_CODE = SERVICE_HOST_PROFILE_OWNED_EXIT_CODE
