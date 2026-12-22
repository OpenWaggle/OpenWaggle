import { HOST_NODE_EXPOSE_GC_OPTION } from '../../application-cli-arguments'
import { HOST_BOOT_FILE_NAME, SESSION_HOST_SERVICE_SWITCH } from '../../host-main-file'
import {
  LEGACY_MANAGED_CLI_SHIM_MARKER,
  MANAGED_CLI_SHIM_MARKER,
} from '../../services/cli-shim-content'
import type { PreferredHostTarget } from './systemd-service'

export const SYSTEMD_SERVICE_NAME = 'openwaggle-host.service'
export const SYSTEMD_UNIT_MARKER = '# Managed by OpenWaggle.'
export const DESKTOP_HOST_SERVICE_SCRIPT_NAME = 'desktop-host-service.sh'
const SYSTEMD_RESTART_SECONDS = 5
const SYSTEMD_TIMEOUT_STOP_SECONDS = 35
const SHIM_HEADER_LINES = 2
const STANDARD_LINUX_PATH_ENTRIES = [
  '/usr/local/sbin',
  '/usr/local/bin',
  '/usr/sbin',
  '/usr/bin',
  '/sbin',
  '/bin',
] as const
const DEFAULT_SYSTEMD_SERVICE_PATH = `%h/.local/bin:${STANDARD_LINUX_PATH_ENTRIES.join(':')}`
const UNSAFE_PATH_CHARS = /[\r\n\0]/u

/** Quotes an argument for systemd `ExecStart=` (escaping backslashes, quotes, `%`, and `$`). */
export function systemdExecQuote(value: string) {
  if (UNSAFE_PATH_CHARS.test(value)) {
    throw new Error('systemd ExecStart arguments cannot contain newline or NUL characters.')
  }
  const escaped = value
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('%', '%%')
    // A replacer function, since `$$` in a replacement string means one literal `$`
    .replaceAll('$', () => '$$')
  return /\s|['"\\$]/u.test(value) ? `"${escaped}"` : escaped
}

function systemdEnvironmentEscape(value: string) {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%')
}

function isSafeAbsolutePathEntry(entry: string, excludePrefix?: string) {
  if (!entry.startsWith('/') || UNSAFE_PATH_CHARS.test(entry)) return false
  if (excludePrefix && (entry === excludePrefix || entry.startsWith(`${excludePrefix}/`))) {
    return false
  }
  return true
}

/**
 * Builds the `PATH` the systemd user service starts with (ADR 0095): always includes
 * `~/.local/bin` and standard Linux system directories, plus safe absolute entries from the
 * installing account's `PATH` so agent tools are available at boot even before a login shell runs,
 * while excluding versioned standalone Host directories that rotate on update.
 */
export function buildServicePath(homeDir: string, currentPath?: string, excludePrefix?: string) {
  const entries: string[] = []
  const seen = new Set<string>()
  const add = (candidate: string) => {
    const normalized = candidate.length > 1 ? candidate.replace(/\/+$/u, '') : candidate
    if (!isSafeAbsolutePathEntry(normalized, excludePrefix) || seen.has(normalized)) return
    seen.add(normalized)
    entries.push(normalized)
  }

  if (homeDir && isSafeAbsolutePathEntry(homeDir)) {
    add(`${homeDir.replace(/\/+$/u, '')}/.local/bin`)
  }
  if (currentPath) {
    for (const part of currentPath.split(':')) add(part)
  }
  for (const standard of STANDARD_LINUX_PATH_ENTRIES) add(standard)
  return entries.join(':')
}

export function renderSystemdUnit(
  target: PreferredHostTarget,
  options?: { readonly servicePath?: string },
) {
  const execStart =
    target.kind === 'standalone'
      ? `${systemdExecQuote(target.launcherPath)} host run`
      : systemdExecQuote(target.serviceScriptPath)
  const sourceLabel =
    target.kind === 'desktop-app' ? '# Host source: desktop-app' : '# Host source: standalone'
  const pathDirective = options?.servicePath
    ? `Environment="PATH=${systemdEnvironmentEscape(options.servicePath)}"`
    : `Environment="PATH=${DEFAULT_SYSTEMD_SERVICE_PATH}"`
  return `${SYSTEMD_UNIT_MARKER}
${sourceLabel}
[Unit]
Description=OpenWaggle Session Host

[Service]
Type=simple
${pathDirective}
ExecStart=${execStart}
Restart=on-failure
RestartSec=${String(SYSTEMD_RESTART_SECONDS)}
KillMode=mixed
TimeoutStopSec=${String(SYSTEMD_TIMEOUT_STOP_SECONDS)}

[Install]
WantedBy=default.target
`
}

function shellSingleQuote(value: string) {
  return `'${value.replaceAll("'", `'"'"'`)}'`
}

/**
 * Foreground Session Host runner for the Linux desktop AppImage when it serves as the account's
 * boot service (ADR 0095). Mounts or extracts the AppImage and runs its bundled Electron binary
 * as Node (`ELECTRON_RUN_AS_NODE=1`) with `--openwaggle-host-service`, so no X11/Wayland display
 * is needed at boot and in-place AppImage updates take effect on the next service restart.
 */
export function renderDesktopHostServiceScript(appImagePath: string) {
  const quotedApp = shellSingleQuote(appImagePath)
  return `#!/bin/sh
${SYSTEMD_UNIT_MARKER}
set -eu
app=${quotedApp}
[ -x "$app" ] || { echo "OpenWaggle desktop app not found at $app." >&2; exit 1; }
unset APPIMAGE_EXTRACT_AND_RUN
parent=
if [ -n "\${XDG_RUNTIME_DIR:-}" ] && [ -d "\${XDG_RUNTIME_DIR}" ]; then
  parent="\${XDG_RUNTIME_DIR}/openwaggle-appimage"
elif [ -n "\${OPENWAGGLE_USER_DATA_DIR:-}" ]; then
  parent="\${OPENWAGGLE_USER_DATA_DIR}/session-host-appimage"
fi
if [ -n "$parent" ]; then
  mkdir -p "$parent" && chmod 700 "$parent"
  work="$parent/service.$$"
  rm -rf "$work"
  mkdir -m 700 "$work"
else
  work="$(mktemp -d "\${TMPDIR:-/tmp}/openwaggle-appimage.XXXXXX")"
fi
mounter=
mount=
stop_mounter() {
  [ -z "$2" ] || fusermount3 -uz "$2" 2>/dev/null || fusermount -uz "$2" 2>/dev/null || true
  kill -HUP -"$1" 2>/dev/null || true
  [ -z "$2" ] || rmdir "$2" 2>/dev/null || true
}
cleanup() {
  trap '' INT TERM HUP
  [ -z "$mounter" ] || stop_mounter "$mounter" "$mount"
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
setsid "$app" --appimage-mount >"$work/mount" 2>/dev/null </dev/null &
mounter=$!
i=0
while [ "$i" -lt 600 ] && kill -0 "$mounter" 2>/dev/null; do
  mount=$(head -n 1 "$work/mount" 2>/dev/null || true)
  [ -d "$mount" ] && break
  mount=
  sleep 0.05
  i=$((i + 1))
done
if [ -z "$mount" ]; then
  kill -KILL -"$mounter" 2>/dev/null || true
  wait "$mounter" 2>/dev/null || true
  mounter=
  (cd "$work" && "$app" --appimage-extract >/dev/null 2>&1) || { echo "Could not open $app." >&2; exit 1; }
  mount="$work/squashfs-root"
fi
if [ -x "$mount/OpenWaggle" ]; then
  exe="$mount/OpenWaggle"
else
  exe="$mount/openwaggle"
fi
host=
pending=
trap 'if [ -n "$host" ]; then kill -TERM "$host" 2>/dev/null || true; else pending=TERM; fi' TERM
trap 'if [ -n "$host" ]; then kill -HUP "$host" 2>/dev/null || true; else pending=HUP; fi' HUP
trap '' INT
APPIMAGE="$app" APPDIR="$mount" ELECTRON_RUN_AS_NODE=1 NODE_DISABLE_COMPILE_CACHE=1 \\
  "$exe" ${HOST_NODE_EXPOSE_GC_OPTION} "$mount/resources/app.asar/out/main/${HOST_BOOT_FILE_NAME}" --${SESSION_HOST_SERVICE_SWITCH} </dev/null &
host=$!
[ -z "$pending" ] || kill -"$pending" "$host" 2>/dev/null || true
status=0
wait "$host" || status=$?
while kill -0 "$host" 2>/dev/null; do
  status=0
  wait "$host" || status=$?
done
exit "$status"
`
}

export function renderStandaloneCliShim(launcherPath: string) {
  return `#!/bin/sh
${MANAGED_CLI_SHIM_MARKER}
exec ${shellSingleQuote(launcherPath)} "$@"
`
}

export function isManagedCliShim(content: string | null) {
  if (content === null) return false
  const lines = content.split('\n', SHIM_HEADER_LINES)
  return (
    lines[0] === '#!/bin/sh' &&
    (lines[1] === MANAGED_CLI_SHIM_MARKER || lines[1] === LEGACY_MANAGED_CLI_SHIM_MARKER)
  )
}

export function servicePointsToDesktopApp(unitContent: string | null) {
  if (unitContent === null) return false
  return (
    unitContent.includes('# Host source: desktop-app') ||
    unitContent.includes(DESKTOP_HOST_SERVICE_SCRIPT_NAME)
  )
}
