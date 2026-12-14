#!/bin/sh
# The Session Host launcher of a packaged Linux AppImage (ADR 0084), shipped as the app resource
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
# - A folder left by a launcher that was killed is removed by the next launch.
app=$1 exe=$2 entry=$3 gc=$4
unset APPIMAGE_EXTRACT_AND_RUN
parent="${OPENWAGGLE_USER_DATA_DIR:-${TMPDIR:-/tmp}}/session-host-appimage"
mkdir -p "$parent" && chmod 700 "$parent" || exit 1
for old in "$parent"/run.*; do
  [ -d "$old" ] || continue
  kill -0 "${old##*/run.}" 2>/dev/null || rm -rf "$old"
done
work="$parent/run.$$"
rm -rf "$work"
mkdir -m 700 "$work" || exit 1
trap '' TERM
setsid "$app" --appimage-mount >"$work/mount" 2>/dev/null </dev/null &
mounter=$!
mount=
cleanup() {
  trap '' INT TERM HUP
  if [ -n "$mounter" ]; then
    [ -z "$mount" ] || fusermount3 -uz "$mount" 2>/dev/null || fusermount -uz "$mount" 2>/dev/null
    kill -HUP -"$mounter" 2>/dev/null
    i=0
    while [ "$i" -lt 20 ] && kill -0 -"$mounter" 2>/dev/null; do
      [ "$i" -ne 6 ] || kill -KILL -"$mounter" 2>/dev/null
      sleep 0.05
      i=$((i + 1))
    done
    [ -z "$mount" ] || rmdir "$mount" 2>/dev/null
  fi
  rm -rf "$work"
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
[ -z "$pending" ] || kill -"$pending" "$host" 2>/dev/null
status=0
wait "$host" || status=$?
while kill -0 "$host" 2>/dev/null; do
  status=0
  wait "$host" || status=$?
done
exit "$status"
