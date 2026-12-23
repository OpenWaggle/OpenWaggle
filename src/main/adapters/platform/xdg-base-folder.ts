/**
 * An XDG base folder variable's value, or undefined when it is unset, empty or not an absolute
 * path, which the XDG Base Directory spec says to ignore. The Node Host shell, the server CLI and
 * the Host service scripts (`desktop-host-service.sh`, `scripts/appimage-session-host.sh`) all
 * follow this rule, so each finds the folders the others use.
 */
export function xdgBaseFolder(value: string | undefined) {
  return value?.startsWith('/') ? value : undefined
}
