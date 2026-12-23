#!/bin/sh
# The Session Host launcher of a packaged Linux AppImage (ADR 0090), shipped as the app resource
# appimage-session-host.sh and run as: sh -c <this file> openwaggle-appimage-session-host
#   <AppImage> <executable> <Host entry> <Node gc option>
# with the executable and entry relative to the image root. The app reads it at launch and passes
# its text to sh, so the Host does not read it from the app's mount, which ends with the app.
#
# The app runs from a mount its AppImage runtime removes when the app quits, so this mounts the
# AppImage again for the Host, the way T3 Code's CLI launcher does
# (apps/desktop/src/app/DesktopCliShim.ts):
# - The mounter runs in a session of its own and ignores TERM, so a signal to the Host's group or
#   the app quitting cannot unmount the image under the Host. Without FUSE, or without setsid,
#   the runtime cannot mount and the image is extracted into the Host's own folder instead.
# - The shell outlives the Host to unmount: it passes TERM and HUP on to the Host and waits for
#   it, then unmounts lazily, since the Host's children may still be exiting, and stops the
#   mounter's whole group (wrappers such as AppImageLauncher run the runtime as a child).
# - APPIMAGE tells the Host it runs from an AppImage, and Node's compile cache stays off: it is
#   keyed by path, and the mount moves on every start.
# - The folders live on disk, since an extraction unpacks the whole image, in a place only this
#   account can write: the Host's user data, which the app always passes, else
#   XDG_STATE_HOME/openwaggle (~/.local/state/openwaggle, also when XDG_STATE_HOME is relative,
#   which the XDG Base Directory spec says to ignore), as the desktop Host service script
#   does. Without either, and without HOME, it is a fresh mktemp -d folder, never a fixed name in
#   the shared TMPDIR that another account could create first.
# - A launcher that was killed leaves its folder, its mounter and the mount: the next launch
#   unmounts and stops them, and removes the folder, once that launcher's Host has exited too.
#   A mktemp -d folder has a new name on every launch, so no later launch finds what a killed
#   launcher left there; it stays until the system clears TMPDIR.
app=$1 exe=$2 entry=$3 gc=$4
unset APPIMAGE_EXTRACT_AND_RUN
own_parent=
state_home=${XDG_STATE_HOME:-}
case "$state_home" in /*) ;; *) state_home= ;; esac
if [ -n "${OPENWAGGLE_USER_DATA_DIR:-}" ]; then
  parent="$OPENWAGGLE_USER_DATA_DIR/session-host-appimage"
elif [ -n "$state_home" ] || [ -n "${HOME:-}" ]; then
  parent="${state_home:-$HOME/.local/state}/openwaggle/session-host-appimage"
else
  parent=$(mktemp -d "${TMPDIR:-/tmp}/openwaggle-appimage.XXXXXX") || exit 1
  own_parent=1
fi
mkdir -p "$parent" && chmod 700 "$parent" || exit 1
# Unmounts the image at $2 lazily and stops the mounter's group $1.
stop_mounter() {
  [ -z "$2" ] || fusermount3 -uz "$2" 2>/dev/null || fusermount -uz "$2" 2>/dev/null
  kill -HUP -"$1" 2>/dev/null
  i=0
  while [ "$i" -lt 20 ] && kill -0 -"$1" 2>/dev/null; do
    [ "$i" -ne 6 ] || kill -KILL -"$1" 2>/dev/null
    sleep 0.05
    i=$((i + 1))
  done
  [ -z "$2" ] || rmdir "$2" 2>/dev/null
}
# Whether $1 is a mount point still: mountpoint(1) where it exists, else /proc/self/mountinfo,
# which names a mount point by its resolved path and escapes a backslash, space or tab in it as
# octal. OPENWAGGLE_TEST_MOUNTINFO stands in for that file in the launcher's tests only.
is_mounted() {
  if command -v mountpoint >/dev/null 2>&1; then
    mountpoint -q "$1"
    return
  fi
  mountinfo=${OPENWAGGLE_TEST_MOUNTINFO:-/proc/self/mountinfo}
  [ -r "$mountinfo" ] || return 1
  resolved=$(realpath "$1" 2>/dev/null || readlink -f "$1" 2>/dev/null) || resolved=$1
  OPENWAGGLE_MOUNT=$(printf '%s' "$resolved" | sed 's/\\/\\134/g; s/ /\\040/g; s/	/\\011/g') \
    awk '$5 == ENVIRON["OPENWAGGLE_MOUNT"] { found = 1 } END { exit !found }' "$mountinfo"
}
# The desktop Host service script (desktop-host-service.sh) names its folders service.<pid>.
for old in "$parent"/run.* "$parent"/service.*; do
  [ -d "$old" ] || continue
  kill -0 "${old##*.}" 2>/dev/null && continue
  old_host=$(cat "$old/host" 2>/dev/null)
  [ -n "$old_host" ] && kill -0 "$old_host" 2>/dev/null && continue
  old_mounter=$(cat "$old/mounter" 2>/dev/null)
  old_mount=$(head -n 1 "$old/mount" 2>/dev/null)
  # Only a mount still mounted: a mounter gone with it may have left its id to another process.
  [ -n "$old_mounter" ] && [ -n "$old_mount" ] && is_mounted "$old_mount" &&
    stop_mounter "$old_mounter" "$old_mount"
  rm -rf "$old"
done
work="$parent/run.$$"
rm -rf "$work"
mkdir -m 700 "$work" || exit 1
trap '' TERM
setsid "$app" --appimage-mount >"$work/mount" 2>/dev/null </dev/null &
mounter=$!
echo "$mounter" >"$work/mounter"
mount=
cleanup() {
  trap '' INT TERM HUP
  [ -z "$mounter" ] || stop_mounter "$mounter" "$mount"
  rm -rf "$work"
  [ -z "$own_parent" ] || rmdir "$parent" 2>/dev/null
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
i=0
while [ "$i" -lt 600 ] && kill -0 "$mounter" 2>/dev/null; do
  mount=$(head -n 1 "$work/mount")
  [ -d "$mount" ] && break
  mount=
  sleep 0.05
  i=$((i + 1))
done
if [ -z "$mount" ]; then
  kill -KILL -"$mounter" 2>/dev/null
  wait "$mounter" 2>/dev/null
  mounter=
  (cd "$work" && "$app" --appimage-extract >/dev/null 2>&1) || { echo "Could not open $app." >&2; exit 1; }
  mount="$work/squashfs-root"
fi
host= pending=
trap 'if [ -n "$host" ]; then kill -TERM "$host" 2>/dev/null; else pending=TERM; fi' TERM
trap 'if [ -n "$host" ]; then kill -HUP "$host" 2>/dev/null; else pending=HUP; fi' HUP
trap '' INT
APPIMAGE="$app" APPDIR="$mount" ELECTRON_RUN_AS_NODE=1 NODE_DISABLE_COMPILE_CACHE=1 \
  "$mount/$exe" "$gc" "$mount/$entry" </dev/null &
host=$!
echo "$host" >"$work/host"
[ -z "$pending" ] || kill -"$pending" "$host" 2>/dev/null
status=0
wait "$host" || status=$?
while kill -0 "$host" 2>/dev/null; do
  status=0
  wait "$host" || status=$?
done
exit "$status"
