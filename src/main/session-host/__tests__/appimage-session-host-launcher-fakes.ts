/**
 * The fakes the AppImage Host launcher's test runs it against (ADR 0090): an AppImage runtime that
 * mounts by making a folder with a fake Electron in it, prints the folder and waits for HUP, as
 * the real runtime does once TERM is ignored, or, without FUSE, refuses to mount and extracts; a
 * Host; and `fusermount3`, `mountpoint` and `setsid` for PATH (perl's setsid, so it runs on macOS
 * too).
 */
import fs from 'node:fs/promises'

export const FAKE_RUNTIME = `#!/bin/sh
image() {
  mkdir -p "$1/resources/app.asar/out/main"
  cp "$FAKE_HOST" "$1/openwaggle"
  chmod +x "$1/openwaggle"
  : > "$1/resources/app.asar/out/main/host-main.js"
}
case "$1" in
  --appimage-mount)
    if [ -n "$FAKE_NO_FUSE" ]; then echo "fuse: device not found" >&2; exit 1; fi
    mount=$(mktemp -d "$FAKE_ROOT/mount.XXXXXX")
    image "$mount"
    echo "mounter $$ $mount" >> "$FAKE_LOG"
    trap 'echo "mounter unmounted-on-term" >> "$FAKE_LOG"; exit 0' TERM
    trap 'echo "mounter stopped" >> "$FAKE_LOG"; exit 0' HUP
    echo "$mount"
    while :; do sleep 0.05; done
    ;;
  --appimage-extract)
    image "$PWD/squashfs-root"
    echo "extracted $PWD" >> "$FAKE_LOG"
    ;;
esac
`

export const FAKE_HOST = `#!/bin/sh
echo "launcher $PPID" >> "$FAKE_LOG"
echo "host $$ $0 run-as-node=$ELECTRON_RUN_AS_NODE compile-cache-off=$NODE_DISABLE_COMPILE_CACHE appimage=$APPIMAGE extract-and-run=$APPIMAGE_EXTRACT_AND_RUN args=$*" >> "$FAKE_LOG"
trap 'echo "host stopped" >> "$FAKE_LOG"; exit 0' TERM
while :; do sleep 0.05; done
`

export const FAKE_FUSERMOUNT = `#!/bin/sh
echo "fusermount3 $*" >> "$FAKE_LOG"
rm -rf "$2"/*
`

/** A mount point is a fake mount whose image is still in it: \`fusermount3\` empties it. */
export const FAKE_MOUNTPOINT = `#!/bin/sh
[ "$1" = -q ] && [ -e "$2/openwaggle" ]
`

export const FAKE_SETSID = `#!/bin/sh
exec perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or exit 127' -- "$@"
`

export function killQuietly(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(pid, signal)
  } catch {
    // Already gone.
  }
}

export function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export async function exists(target: string) {
  return fs.access(target).then(
    () => true,
    () => false,
  )
}

export function hostFields(line: string) {
  const [, pid, executable] = line.split(' ')
  return { pid: Number(pid), executable: executable ?? '' }
}
